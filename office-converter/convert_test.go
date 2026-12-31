package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"net"
	"runtime"
	"strings"
	"syscall"
	"testing"
)

const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

// office packs parts as Office does, with the relations that lead to them.
func office(main string, parts map[string]string, extra ...string) []byte {
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	add := func(name, text string) {
		w, _ := z.Create(name)
		w.Write([]byte(text))
	}
	dir, base, _ := strings.Cut(main, "/")
	add("[Content_Types].xml", "<Types/>")
	add("_rels/.rels", `<Relationships><Relationship Id="r" Type="`+relationships+`/officeDocument" Target="`+main+`"/></Relationships>`)
	links := strings.Join(extra, "")
	for name, text := range parts {
		add(dir+"/"+name, text)
		kind := strings.TrimSuffix(name, ".xml")
		if strings.HasPrefix(kind, "sheet") {
			links += `<Relationship Id="` + kind + `" Type="` + relationships + `/worksheet" Target="` + name + `"/>`
		} else if name != base {
			links += `<Relationship Id="` + kind + `" Type="` + relationships + `/` + kind + `" Target="` + name + `"/>`
		}
	}
	add(dir+"/_rels/"+base+".rels", "<Relationships>"+links+"</Relationships>")
	z.Close()
	return b.Bytes()
}

func docx(body string, parts map[string]string, extra ...string) []byte {
	all := map[string]string{"document.xml": `<w:document xmlns:w="w" xmlns:r="r" xmlns:wp="wp" xmlns:mc="mc"><w:body>` + body + `</w:body></w:document>`}
	for name, text := range parts {
		all[name] = strings.Replace(text, ">", ` xmlns:w="w">`, 1)
	}
	return office("word/document.xml", all, extra...)
}

func p(props, text string) string {
	return `<w:p><w:pPr>` + props + `</w:pPr><w:r><w:t>` + text + `</w:t></w:r></w:p>`
}

func expect(t *testing.T, file []byte, kind, want string) {
	t.Helper()
	k, text, err := read(file)
	if err != nil || k != kind || text != want {
		t.Errorf("%s %v\n%s\nwant\n%s", k, err, text, want)
	}
}

func TestWord(t *testing.T) {
	list := func(id, level string) string {
		return `<w:numPr><w:ilvl w:val="` + level + `"/><w:numId w:val="` + id + `"/></w:numPr>`
	}
	cell := func(props, text string) string { return `<w:tc><w:tcPr>` + props + `</w:tcPr>` + text + `</w:tc>` }
	body := p(`<w:pStyle w:val="berschrift1"/>`, "Terms") +
		p(list("1", "0"), "First") + p(list("1", "1"), "Inner") + p(list("1", "1"), "Inner two") + p(list("1", "0"), "Second") +
		p(list("2", "0"), "Point") + p(list("3", "0"), "Again") +
		`<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r><w:hyperlink r:id="l"><w:r><w:t>the site</w:t></w:r></w:hyperlink><w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>moved</w:t></w:r></w:moveFrom><w:r><w:footnoteReference w:id="2"/><w:drawing><wp:docPr id="1" descr="A chart"/></w:drawing></w:r></w:p>` +
		`<w:tbl><w:tr>` + cell(`<w:gridSpan w:val="2"/>`, p("", "Wide")) + cell("", p("", "a|b")) + `</w:tr>` +
		`<w:tr>` + cell(`<w:vMerge w:val="restart"/>`, p("", "one")+p("", "two")) + cell("", "") + cell("", `<w:tbl><w:tr>`+cell("", p("", "x"))+cell("", p("", "y"))+`</w:tr></w:tbl><w:p/>`) + `</w:tr>` +
		`<w:tr>` + cell(`<w:vMerge/>`, p("", "hidden")) + cell("", p("", "2")) + cell("", p("", "3")) + `</w:tr></w:tbl>` +
		`<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>` + p("", "In a box") + `</w:txbxContent></mc:Choice><mc:Fallback>` + p("", "In a box") + `</mc:Fallback></mc:AlternateContent></w:r></w:p>`
	level := func(n, format, text string) string {
		return `<w:lvl w:ilvl="` + n + `"><w:start w:val="1"/><w:numFmt w:val="` + format + `"/><w:lvlText w:val="` + text + `"/></w:lvl>`
	}
	expect(t, docx(body, map[string]string{
		"styles.xml": `<w:styles><w:style w:styleId="base"><w:name w:val="heading 1"/></w:style><w:style w:styleId="berschrift1"><w:name w:val="Mine"/><w:basedOn w:val="base"/></w:style></w:styles>`,
		"numbering.xml": `<w:numbering><w:abstractNum w:abstractNumId="7">` + level("0", "decimal", "%1.") + level("1", "lowerLetter", "%1(%2)") + `</w:abstractNum><w:abstractNum w:abstractNumId="8">` + level("0", "bullet", "•") + `</w:abstractNum>` +
			`<w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="7"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>`,
		"footnotes.xml": `<w:footnotes><w:footnote w:type="separator" w:id="0">` + p("", "line") + `</w:footnote><w:footnote w:id="2">` + p("", "Small print") + `</w:footnote></w:footnotes>`,
		"comments.xml":  `<w:comments><w:comment>` + p("", "secret") + `</w:comment></w:comments>`,
	}, `<Relationship Id="l" Type="`+relationships+`/hyperlink" Target="https://example.org" TargetMode="External"/>`), "word", `[This document has comments, which are not shown here.]

# Terms

1. First
  1(a) Inner
  1(b) Inner two
2. Second
- Point
1. Again

See [the site](https://example.org)[^2][Picture: A chart]

| Wide |  | a\|b |
| --- | --- | --- |
| one<br>two |  | x; y |
|  | 2 | 3 |

In a box

[^2]: Small print
`)
}

func TestExcel(t *testing.T) {
	expect(t, office("xl/workbook.xml", map[string]string{
		"workbook.xml":      `<workbook xmlns:r="r"><workbookPr/><sheets><sheet name="Plan" sheetId="1" r:id="sheet1"/><sheet name="Old" sheetId="2" state="hidden" r:id="sheet2"/><sheet name="Chart" sheetId="3" r:id="none"/></sheets></workbook>`,
		"sharedStrings.xml": `<sst><si><t>Rent</t></si><si><r><t>two </t></r><r><t>parts</t></r><rPh><t>no</t></rPh></si></sst>`,
		"styles.xml":        `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-409]d\-mmm;@"/><numFmt numFmtId="171" formatCode="[h]:mm"/><numFmt numFmtId="172" formatCode="#,##0&quot; days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="172"/><xf numFmtId="10"/><xf numFmtId="22"/></cellXfs></styleSheet>`,
		"sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="AB1" t="inlineStr"><is><t>far
away</t></is></c></row>` +
			`<row r="3"><c r="A3" s="1"><v>46388</v></c><c r="B3" s="2"><v>46388</v></c><c r="C3" s="3"><v>1.5</v></c><c r="D3" s="4"><v>18000</v></c><c r="E3" s="5"><v>0.07</v></c><c r="F3" s="6"><v>46388.75</v></c></row>` +
			`<row r="4" hidden="1"><c r="A4"><f>0.1+0.2</f><v>0.30000000000000004</v></c><c r="B4"><f>SUM(A1:A3)</f><v></v></c><c r="C4" t="b"><v>1</v></c><c r="D4" t="e"><v>#DIV/0!</v></c><c r="E4" t="str"><f>""</f><v></v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>`,
		"sheet2.xml": `<worksheet><sheetData/></worksheet>`,
	}), "excel", `Excel workbook. Each line is a row: its number, then column=value; empty cells are left out. Formulas show the value Excel last saved.
Sheets and where they begin:
- "Plan": line 7, 3 rows
- "Old" (hidden): line 13, 0 rows
- "Chart": a chart, not shown

## Sheet "Plan"
Merged cells (the first one has the value): A1:B1
1: A=Rent | C=two parts | AB=far away
3: A=2027-01-01 | B=2027-01-01 | C=36:00:00 | D=18000 | E=7% | F=2027-01-01 18:00:00
4 (hidden): A=0.3 | B=(not calculated: SUM(A1:A3)) | C=TRUE | D=#DIV/0!

## Sheet "Old" (hidden)
(empty)

`)
}

func TestLongFiles(t *testing.T) {
	row := `<row><c t="inlineStr"><is><t>` + strings.Repeat("word ", 4000) + `</t></is></c><c t="inlineStr"><is><t>` + strings.Repeat("ü", 30000) + `</t></is></c></row>`
	_, text, err := read(office("xl/workbook.xml", map[string]string{
		"workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="A" r:id="sheet1"/><sheet name="B" r:id="sheet2"/></sheets></workbook>`,
		"sheet1.xml":   `<worksheet><sheetData>` + strings.Repeat(row, 200) + `</sheetData></worksheet>`,
		"sheet2.xml":   `<worksheet><sheetData>` + row + `</sheetData></worksheet>`,
	}))
	if err != nil || len(text) > maxText+100_000 || !strings.Contains(text, cutNote) || !strings.Contains(text, `- "B": not shown`) || !strings.Contains(text, "\n2 (continued): B=ü") {
		t.Error(err, len(text), text[:300])
	}
	for line := range strings.Lines(text) {
		if len(line) > maxLine+1 {
			t.Error("a line of", len(line))
		}
	}
	_, text, err = read(docx(strings.Repeat(p("", strings.Repeat("long ", 20000)), 100), nil))
	if err != nil || len(text) > maxText+1000 || !strings.HasPrefix(text, "["+cutNote) {
		t.Error(err, len(text))
	}
}

func TestRefused(t *testing.T) {
	ole := []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}
	good := docx(p("", "hello"), nil)
	secret := `<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]>`
	plain := func(name, text string) []byte {
		var b bytes.Buffer
		z := zip.NewWriter(&b)
		w, _ := z.Create(name)
		w.Write([]byte(text))
		z.Close()
		return b.Bytes()
	}
	for name, c := range map[string]struct {
		file []byte
		why  trouble
	}{
		"password":         {append(ole, []byte("E\x00n\x00c\x00r\x00y\x00p\x00t\x00e\x00d\x00P\x00a\x00c\x00k\x00a\x00g\x00e\x00")...), password},
		"old":              {append(ole, "WordDocument"...), old},
		"cut off":          {good[:len(good)/2], damaged},
		"no zip":           {[]byte("hello"), other},
		"another zip":      {plain("a.txt", "hello"), other},
		"entity":           {office("word/document.xml", map[string]string{"document.xml": secret + `<document><p><t>&x;</t></p></document>`}), damaged},
		"unknown entity":   {docx(p("", "&x;"), nil), damaged},
		"XML not finished": {office("word/document.xml", map[string]string{"document.xml": `<document><p><t>a`}), damaged},
		"presentation":     {office("ppt/presentation.xml", map[string]string{"presentation.xml": `<presentation/>`}), other},
		"bomb":             {docx(p("", strings.Repeat(" ", maxUnpacked)), nil), large},
	} {
		_, text, err := read(c.file)
		if !errors.Is(err, c.why) || text != "" {
			t.Errorf("%s: %v %.100q, want %s", name, err, text, c.why)
		}
	}
}

// Whatever a file says, reading it ends with an answer. More: go test -fuzz=.
func FuzzRead(f *testing.F) {
	for _, s := range []string{`</p></tc></tr></tbl>`, `<tc><tr/></tc><p><tbl><p><hyperlink/></p></tbl></p>`, `<row r="-1"><c r="ZZZZ9" t="s"><v>99</v></c></row>`, `<c><v>1e999</v></c>`, `<p><numPr><ilvl val="99"/><numId val="1"/></numPr><t>x</t></p>`} {
		f.Add(s, s)
	}
	f.Fuzz(func(t *testing.T, a, b string) {
		for _, main := range []string{"document", "workbook"} {
			read(office("x/main.xml", map[string]string{"main.xml": "<" + main + `><sheet id="sheet1"/>` + a + "</" + main + ">", "sheet1.xml": "<s>" + b + "</s>", "styles.xml": "<s>" + b + "</s>", "numbering.xml": `<s><num numId="1"/>` + b + "</s>", "sharedStrings.xml": "<s>" + b + "</s>"}))
		}
	})
}

func TestNoConnections(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error)
	go func() {
		runtime.LockOSThread() // only this thread, which ends with the goroutine
		if err := filter(0); err != nil {
			done <- err
			return
		}
		_, _, e := syscall.RawSyscall(syscall.SYS_SOCKET, syscall.AF_INET, syscall.SOCK_DGRAM, 0)
		if e != syscall.EPERM {
			done <- errors.New("a socket could be opened")
		}
		done <- nil
	}()
	if err := <-done; err != nil {
		t.Error(err)
	}
	l.Close()
}
