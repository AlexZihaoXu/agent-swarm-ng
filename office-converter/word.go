package main

import (
	"regexp"
	"strconv"
	"strings"
)

// Word as Markdown: headings, lists with Word's own numbers, tables, links and footnotes.
type word struct {
	z         *archive
	styles    map[string]*style
	levels    map[string]*[9]level // of an abstract numbering
	numbers   map[string]*numbering
	counters  map[string]*[9]int // of an abstract numbering; 0 is not begun
	links     map[string]string
	out       strings.Builder
	afterItem bool
	paragraph []*paragraph // more than one with text boxes
	tables    []*table     // more than one with tables in tables
	note      string       // begins the next paragraph: a footnote's mark
}

type style struct {
	name, basedOn string
	props         properties
}

// properties a paragraph has itself or from its style.
type properties struct {
	outline       int // heading level from 1; 0 is none
	number, level string
}

type level struct {
	format, text string
	start        int
}

type numbering struct {
	abstract string
	starts   map[int]int
	begun    bool
}

type paragraph struct {
	text   strings.Builder
	style  string
	props  properties
	link   string
	linkAt int
}

type table struct {
	rows [][]string
	row  []string
	cell []string
	span int
	same bool // continues the cell above
}

func readWord(z *archive, main string) (string, error) {
	w := &word{z: z, styles: map[string]*style{}, levels: map[string]*[9]level{}, numbers: map[string]*numbering{}, counters: map[string]*[9]int{}}
	notes, comments := []string{}, false
	for _, r := range z.relations(main) {
		switch {
		case r.external || !z.has(r.target):
		case strings.HasSuffix(r.kind, "/styles"):
			w.readStyles(r.target)
		case strings.HasSuffix(r.kind, "/numbering"):
			w.readNumbering(r.target)
		case strings.HasSuffix(r.kind, "/footnotes"), strings.HasSuffix(r.kind, "/endnotes"):
			notes = append(notes, r.target)
		case strings.HasSuffix(r.kind, "/comments"):
			z.walk(r.target, walker{start: func(name string, _ attributes) error {
				comments = comments || name == "comment"
				return nil
			}})
		}
	}
	if err := w.read(main); err != nil {
		return "", err
	}
	for _, n := range notes {
		if err := w.read(n); err == large {
			return "", err
		}
	}
	text, cut := lines(w.out.String())
	if comments {
		text = "[This document has comments, which are not shown here.]\n\n" + text
	}
	if cut {
		text = "[" + cutNote + "]\n\n" + text
	}
	return text, nil
}

func (w *word) read(part string) error {
	w.links = map[string]string{}
	for _, r := range w.z.relations(part) {
		if r.external && strings.HasSuffix(r.kind, "/hyperlink") {
			w.links[r.id] = r.target
		}
	}
	inText := false
	return w.z.walk(part, walker{
		start: func(name string, a attributes) error {
			val := a.get("val")
			switch name {
			case "Fallback", "moveFrom", "del", "pPrChange", "rPrChange", "tabs":
				return errSkip // said twice, no longer there, or what it was before
			case "p":
				w.paragraph = append(w.paragraph, &paragraph{})
				return nil
			case "tbl":
				w.tables = append(w.tables, &table{})
				return nil
			case "footnote", "endnote":
				if a.get("type") != "" {
					return errSkip // the line above the notes
				}
				w.note = noteMark(name, a) + ": "
				return nil
			}
			if n := len(w.tables); n > 0 {
				t := w.tables[n-1]
				switch name {
				case "tr":
					t.row = nil
				case "gridBefore":
					t.row = append(t.row, make([]string, small(val))...)
				case "tc":
					t.cell, t.span, t.same = nil, 1, false
				case "gridSpan":
					t.span = max(1, small(val))
				case "vMerge":
					t.same = val != "restart"
				}
			}
			if len(w.paragraph) == 0 {
				return nil
			}
			p := w.paragraph[len(w.paragraph)-1]
			switch name {
			case "t":
				inText = true
			case "tab":
				p.text.WriteByte(' ')
			case "br", "cr":
				p.text.WriteByte('\n')
			case "noBreakHyphen":
				p.text.WriteByte('-')
			case "pStyle":
				p.style = val
			case "hyperlink":
				p.link, p.linkAt = w.links[a.get("id")], p.text.Len()
			case "docPr":
				alt := a.get("descr")
				if alt == "" {
					alt = a.get("title")
				}
				p.text.WriteString(strings.TrimSuffix("[Picture: "+oneLine(alt), ": ") + "]")
			case "footnoteReference", "endnoteReference":
				p.text.WriteString(noteMark(name, a))
			default:
				p.props.set(name, val)
			}
			return nil
		},
		text: func(s []byte) {
			if inText && len(w.paragraph) > 0 {
				w.paragraph[len(w.paragraph)-1].text.Write(s)
			}
		},
		end: func(name string) error {
			switch name {
			case "t":
				inText = false
			case "hyperlink":
				if n := len(w.paragraph); n > 0 && w.paragraph[n-1].link != "" {
					p := w.paragraph[n-1]
					all := p.text.String()
					p.text.Reset()
					p.text.WriteString(all[:p.linkAt])
					if label := all[p.linkAt:]; strings.TrimSpace(label) != "" {
						p.text.WriteString("[" + label + "](" + p.link + ")")
					}
					p.link = ""
				}
			case "p":
				p := w.paragraph[len(w.paragraph)-1]
				w.paragraph = w.paragraph[:len(w.paragraph)-1]
				w.endParagraph(p)
			case "tc", "tr", "tbl":
				w.endTable(name)
			}
			if w.out.Len() > maxText {
				return errStop
			}
			return nil
		},
	})
}

func noteMark(name string, a attributes) string {
	if strings.HasPrefix(name, "end") {
		return "[^end" + a.get("id") + "]"
	}
	return "[^" + a.get("id") + "]"
}

// small is a count from the file, kept to what Word allows.
func small(s string) int {
	n, _ := strconv.Atoi(s)
	return min(max(n, 0), 63)
}

func (p *properties) set(name, val string) {
	switch name {
	case "outlineLvl":
		if n, err := strconv.Atoi(val); err == nil && n >= 0 && n < 9 {
			p.outline = n + 1
		}
	case "numId":
		p.number = val
	case "ilvl":
		p.level = val
	}
}

func (w *word) endParagraph(p *paragraph) {
	props := p.props
	for id, depth := p.style, 0; w.styles[id] != nil && depth < 10; depth++ {
		s := w.styles[id]
		if props.outline == 0 {
			props.outline = s.props.outline
		}
		if props.number == "" {
			props.number = s.props.number
		}
		if props.level == "" {
			props.level = s.props.level
		}
		id = s.basedOn
	}
	label, depth := w.label(props)
	text := strings.TrimSpace(p.text.String())
	if text == "" {
		return
	}
	if len(w.tables) > 0 {
		t := w.tables[len(w.tables)-1]
		t.cell = append(t.cell, strings.TrimSpace(label+" "+text))
		return
	}
	switch {
	case w.note != "":
		text, w.note = w.note+text, ""
	case props.outline > 0:
		text = strings.Repeat("#", min(props.outline, 6)) + " " + oneLine(label+" "+text)
	case label != "":
		indent := strings.Repeat("  ", depth)
		w.block(indent+label+" "+strings.ReplaceAll(text, "\n", "\n"+indent+"  "), true)
		return
	}
	w.block(text, false)
}

func (w *word) block(text string, item bool) {
	if w.out.Len() > 0 && !(item && w.afterItem) {
		w.out.WriteByte('\n')
	}
	w.afterItem = item
	w.out.WriteString(text)
	w.out.WriteByte('\n')
}

func (w *word) endTable(name string) {
	if len(w.tables) == 0 {
		return
	}
	t := w.tables[len(w.tables)-1]
	switch name {
	case "tc":
		text := strings.Join(t.cell, "\n")
		if t.same {
			text = ""
		}
		t.row = append(t.row, append([]string{text}, make([]string, max(t.span, 1)-1)...)...)
		t.cell = nil
	case "tr":
		t.rows = append(t.rows, t.row)
	case "tbl":
		w.tables = w.tables[:len(w.tables)-1]
		if len(t.rows) == 0 {
			return
		}
		var b strings.Builder
		if n := len(w.tables); n > 0 { // a table in a cell: Markdown has no such thing
			for i, row := range t.rows {
				if i > 0 {
					b.WriteByte('\n')
				}
				b.WriteString(strings.Join(row, "; "))
			}
			w.tables[n-1].cell = append(w.tables[n-1].cell, b.String())
			return
		}
		for i, row := range t.rows {
			b.WriteByte('|')
			for _, cell := range row {
				b.WriteString(" " + inCell.Replace(cell) + " |")
			}
			b.WriteByte('\n')
			if i == 0 {
				b.WriteString("|" + strings.Repeat(" --- |", len(row)) + "\n")
			}
		}
		w.block(strings.TrimSuffix(b.String(), "\n"), false)
	}
}

var inCell = strings.NewReplacer("|", `\|`, "\n", "<br>")

var headingStyle = regexp.MustCompile(`(?i)^heading ([1-9])$`)

func (w *word) readStyles(part string) {
	s := &style{}
	w.z.walk(part, walker{start: func(name string, a attributes) error {
		val := a.get("val")
		switch name {
		case "tblStylePr", "docDefaults":
			return errSkip
		case "style":
			s = &style{}
			w.styles[a.get("styleId")] = s
		case "name":
			// Word keeps the English names of its own styles in every language.
			s.name = val
			if m := headingStyle.FindStringSubmatch(val); m != nil {
				s.props.outline, _ = strconv.Atoi(m[1])
			} else if strings.EqualFold(val, "title") {
				s.props.outline = 1
			}
		case "basedOn":
			s.basedOn = val
		default:
			s.props.set(name, val)
		}
		return nil
	}})
}

func (w *word) readNumbering(part string) {
	levels, one, at := &[9]level{}, &numbering{}, 0
	inNum := false
	w.z.walk(part, walker{start: func(name string, a attributes) error {
		val := a.get("val")
		switch name {
		case "abstractNum":
			levels, inNum = &[9]level{}, false
			w.levels[a.get("abstractNumId")] = levels
		case "num":
			one, inNum = &numbering{starts: map[int]int{}}, true
			w.numbers[a.get("numId")] = one
		case "abstractNumId":
			one.abstract = val
		case "lvl", "lvlOverride":
			at = min(small(a.get("ilvl")), 8)
			if name == "lvl" && inNum {
				return errSkip // a level of its own look: its number still counts
			}
		case "startOverride":
			one.starts[at] = small16(val)
		case "start":
			levels[at].start = small16(val)
		case "numFmt":
			levels[at].format = val
		case "lvlText":
			levels[at].text = val
		}
		return nil
	}})
}

func small16(s string) int {
	n, _ := strconv.Atoi(s)
	return min(max(n, 0), 32767)
}

var place = regexp.MustCompile(`%[1-9]`)

// label is what Word writes before a numbered paragraph ("3.2.", "(a)"), or "-", and how deep it is.
func (w *word) label(p properties) (string, int) {
	n := w.numbers[p.number]
	if n == nil {
		return "", 0
	}
	levels, at := w.levels[n.abstract], min(small(p.level), 8)
	if levels == nil {
		return "-", at
	}
	count := w.counters[n.abstract]
	if count == nil {
		count = &[9]int{}
		w.counters[n.abstract] = count
	}
	if !n.begun {
		n.begun = true
		for l, start := range n.starts {
			count[l] = start - 1
			levels[l].start = start
		}
	}
	if count[at] == 0 {
		count[at] = levels[at].start
	} else {
		count[at]++
	}
	for l := at + 1; l < 9; l++ {
		count[l] = 0
	}
	switch levels[at].format {
	case "bullet", "":
		return "-", at
	case "none":
		return "", at
	}
	return place.ReplaceAllStringFunc(levels[at].text, func(m string) string {
		l := int(m[1] - '1')
		return numeral(levels[l].format, max(count[l], levels[l].start))
	}), at
}

func numeral(format string, n int) string {
	switch {
	case strings.HasSuffix(format, "Letter") && n > 0 && n <= 26*4:
		s := strings.Repeat(string(rune('a'+(n-1)%26)), (n-1)/26+1)
		if format == "upperLetter" {
			return strings.ToUpper(s)
		}
		return s
	case strings.HasSuffix(format, "Roman") && n > 0 && n < 4000:
		s := ""
		for _, r := range []struct {
			n int
			s string
		}{{1000, "m"}, {900, "cm"}, {500, "d"}, {400, "cd"}, {100, "c"}, {90, "xc"}, {50, "l"}, {40, "xl"}, {10, "x"}, {9, "ix"}, {5, "v"}, {4, "iv"}, {1, "i"}} {
			for ; n >= r.n; n -= r.n {
				s += r.s
			}
		}
		if format == "upperRoman" {
			return strings.ToUpper(s)
		}
		return s
	}
	return strconv.Itoa(n)
}
