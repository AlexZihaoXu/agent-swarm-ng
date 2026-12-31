package main

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Excel as text: a line for each row, with its number and the column of each value, so that any page of it can be read by
// itself and a cell can be named.
type excel struct {
	z        *archive
	strings  []string
	formats  []format // by a cell's style
	from1904 bool
}

type format int

const (
	plain format = iota
	date
	elapsed
	percent
)

type sheet struct{ name, part, note string }

const maxNamed = 100 // merged areas that are named

func readExcel(z *archive, main string) (string, error) {
	x := &excel{z: z}
	parts := map[string]string{}
	for _, r := range z.relations(main) {
		switch {
		case r.external:
		case strings.HasSuffix(r.kind, "/worksheet"):
			parts[r.id] = r.target
		case strings.HasSuffix(r.kind, "/sharedStrings"):
			if err := x.readStrings(r.target); err != nil {
				return "", err
			}
		case strings.HasSuffix(r.kind, "/styles"):
			if err := x.readStyles(r.target); err != nil {
				return "", err
			}
		}
	}
	var sheets []sheet
	if err := z.walk(main, walker{start: func(name string, a attributes) error {
		switch name {
		case "workbookPr":
			x.from1904 = truth(a.get("date1904"))
		case "sheet":
			s := sheet{name: oneLine(a.get("name")), part: parts[a.get("id")]}
			if state := a.get("state"); state != "" && state != "visible" {
				s.note = " (hidden)"
			}
			sheets = append(sheets, s)
		}
		return nil
	}}); err != nil {
		return "", err
	}
	var body strings.Builder
	index := make([]string, len(sheets))
	// The lines before the first sheet: two of introduction, the index, and an empty one.
	line, cut := len(sheets)+4, false
	for i, s := range sheets {
		index[i] = fmt.Sprintf("- %q%s: ", s.name, s.note)
		if s.part == "" {
			index[i] += "a chart, not shown"
			continue
		}
		if cut {
			index[i] += "not shown"
			continue
		}
		rows, count, full, err := x.sheet(s.part, maxText-body.Len())
		if err != nil {
			return "", err
		}
		cut = full
		text := fmt.Sprintf("## Sheet %q%s\n%s\n", s.name, s.note, rows)
		index[i] += fmt.Sprintf("line %d, %d %s", line, count, map[bool]string{true: "row", false: "rows"}[count == 1])
		if full {
			index[i] += ", the rest is not shown"
		}
		body.WriteString(text)
		line += strings.Count(text, "\n")
	}
	head := "Excel workbook. Each line is a row: its number, then column=value; empty cells are left out. Formulas show the value Excel last saved."
	second := "Sheets and where they begin:"
	if cut {
		second = cutNote + " " + second
	}
	return head + "\n" + second + "\n" + strings.Join(append(index, "", ""), "\n") + body.String(), nil
}

func truth(s string) bool { return s == "1" || s == "true" }

func (x *excel) readStrings(part string) error {
	var b strings.Builder
	in, phonetic := false, false
	return x.z.walk(part, walker{
		start: func(name string, _ attributes) error {
			switch name {
			case "rPh":
				phonetic = true // how to say it, in Japanese
			case "t":
				in = !phonetic
			}
			return nil
		},
		text: func(s []byte) {
			if in {
				b.Write(s)
			}
		},
		end: func(name string) error {
			switch name {
			case "rPh":
				phonetic = false
			case "t":
				in = false
			case "si":
				x.strings = append(x.strings, b.String())
				b.Reset()
			}
			return nil
		},
	})
}

var (
	quoted   = regexp.MustCompile(`"[^"]*"|\\.|_.|\*.`)
	brackets = regexp.MustCompile(`\[[^\]]*\]`)
	clock    = regexp.MustCompile(`(?i)\[(h+|m+|s+)\]`)
)

func formatOf(id, code string) format {
	if code == "" {
		switch n, _ := strconv.Atoi(id); {
		case n == 9 || n == 10:
			return percent
		case n == 46:
			return elapsed
		case n >= 14 && n <= 22, n >= 27 && n <= 36, n == 45, n == 47, n >= 50 && n <= 58:
			return date
		}
		return plain
	}
	code = quoted.ReplaceAllString(code, "")
	if clock.MatchString(code) {
		return elapsed
	}
	code = strings.ToLower(brackets.ReplaceAllString(code, ""))
	switch {
	case strings.ContainsAny(code, "ymdhs"):
		return date
	case strings.Contains(code, "%"):
		return percent
	}
	return plain
}

func (x *excel) readStyles(part string) error {
	own, cells := map[string]string{}, false
	return x.z.walk(part, walker{
		start: func(name string, a attributes) error {
			switch name {
			case "numFmt":
				own[a.get("numFmtId")] = a.get("formatCode")
			case "cellXfs":
				cells = true
			case "xf":
				if cells {
					id := a.get("numFmtId")
					x.formats = append(x.formats, formatOf(id, own[id]))
				}
			}
			return nil
		},
		end: func(name string) error {
			if name == "cellXfs" {
				return errStop
			}
			return nil
		},
	})
}

// sheet gives a sheet's rows in at most room bytes; full when there was more.
func (x *excel) sheet(part string, room int) (rows string, count int, full bool, err error) {
	var (
		b, value, formula strings.Builder
		into              *strings.Builder
		row, column       int
		label             string
		empty             bool
		rowAt             int
		kind, style       string
		phonetic, isF     bool
		merged            []string
		merges            int
	)
	err = x.z.walk(part, walker{
		start: func(name string, a attributes) error {
			switch name {
			case "row":
				row++
				if n, err := strconv.Atoi(a.get("r")); err == nil && n > 0 {
					row = n
				}
				column, empty, label = 0, true, strconv.Itoa(row)
				if truth(a.get("hidden")) {
					label += " (hidden)"
				}
			case "c":
				column++
				if n := columnNumber(a.get("r")); n > 0 {
					column = n
				}
				kind, style, isF = a.get("t"), a.get("s"), false
				value.Reset()
				formula.Reset()
			case "f":
				into, isF = &formula, true
			case "v":
				into = &value
			case "t":
				if !phonetic {
					into = &value
				}
			case "rPh":
				phonetic = true
			case "mergeCell":
				if merges++; merges <= maxNamed {
					merged = append(merged, oneLine(a.get("ref")))
				}
			}
			return nil
		},
		text: func(s []byte) {
			if into != nil {
				into.Write(s)
			}
		},
		end: func(name string) error {
			switch name {
			case "f", "v", "t":
				into = nil
			case "rPh":
				phonetic = false
			case "c":
				v := oneLine(x.value(kind, style, value.String()))
				if v == "" && isF && kind != "str" { // written by a program that does not calculate
					v = "(not calculated: " + oneLine(formula.String()) + ")"
				}
				if v == "" {
					return nil
				}
				switch {
				case empty:
					b.WriteString(label + ": ")
					empty, rowAt = false, b.Len()
					count++
				case b.Len()-rowAt+len(v) > maxLine/2: // a row longer than a page goes on in the next line
					b.WriteString("\n" + label + " (continued): ")
					rowAt = b.Len()
				default:
					b.WriteString(" | ")
				}
				b.WriteString(columnName(column) + "=" + v)
			case "row":
				if !empty {
					b.WriteByte('\n')
				}
			}
			if b.Len() > room {
				full = true
				return errStop
			}
			return nil
		},
	})
	if err != nil {
		return "", 0, false, err
	}
	if merges > 0 {
		rows = "Merged cells (the first one has the value): " + strings.Join(merged, ", ")
		if merges > maxNamed {
			rows += fmt.Sprintf(" and %d more", merges-maxNamed)
		}
		rows += "\n"
	}
	text, _ := lines(b.String())
	if count == 0 {
		text = "(empty)\n"
	} else if !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	return rows + text, count, full, nil
}

func (x *excel) value(kind, style, v string) string {
	switch kind {
	case "s":
		if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n >= 0 && n < len(x.strings) {
			return strings.ReplaceAll(x.strings[n], "_x000D_", "")
		}
		return ""
	case "b":
		if v == "" {
			return ""
		}
		return map[bool]string{true: "TRUE", false: "FALSE"}[truth(v)]
	case "str", "inlineStr", "e", "d":
		return strings.ReplaceAll(v, "_x000D_", "")
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		return v
	}
	how := plain
	if n, err := strconv.Atoi(style); err == nil && n >= 0 && n < len(x.formats) {
		how = x.formats[n]
	}
	switch how {
	case date:
		if s := dateText(f, x.from1904); s != "" {
			return s
		}
	case elapsed:
		if math.Abs(f) < 1e6 {
			s := int64(math.Round(math.Abs(f) * 86400))
			return fmt.Sprintf("%s%d:%02d:%02d", map[bool]string{true: "-"}[f < 0], s/3600, s/60%60, s%60)
		}
	case percent:
		return numberText(f*100) + "%"
	}
	return numberText(f)
}

// numberText has the 15 digits Excel keeps: 0.1+0.2 is 0.3.
func numberText(f float64) string {
	f, _ = strconv.ParseFloat(strconv.FormatFloat(f, 'g', 15, 64), 64)
	if a := math.Abs(f); a != 0 && (a < 1e-6 || a >= 1e15) {
		return strconv.FormatFloat(f, 'g', -1, 64)
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}

// dateText: Excel counts days from the end of 1899, or from 1904.
func dateText(days float64, from1904 bool) string {
	if days < 0 || days >= 2958466 {
		return ""
	}
	start := time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)
	if from1904 {
		start = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)
	} else if days < 60 {
		start = start.AddDate(0, 0, 1) // Excel has a 29 February 1900
	}
	whole := math.Floor(days)
	t := start.AddDate(0, 0, int(whole)).Add(time.Duration(math.Round((days-whole)*86400)) * time.Second)
	switch {
	case days == whole && days > 0:
		return t.Format("2006-01-02")
	case days < 1 && !from1904:
		return t.Format("15:04:05")
	}
	return t.Format("2006-01-02 15:04:05")
}

// columnNumber of "AB12" is 28; 0 when it has none.
func columnNumber(ref string) (n int) {
	for i := 0; i < len(ref) && i < 3 && ref[i] >= 'A' && ref[i] <= 'Z'; i++ {
		n = n*26 + int(ref[i]-'A') + 1
	}
	return n
}

func columnName(n int) (s string) {
	for ; n > 0; n = (n - 1) / 26 {
		s = string(rune('A'+(n-1)%26)) + s
	}
	return s
}
