package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"path"
	"strings"
	"unicode/utf8"
)

const (
	// Of a whole file, counted as it is unpacked: what a zip says about itself can be a lie.
	maxUnpacked = 256 << 20
	// The backend pages by lines of at most 50,000 bytes.
	maxLine = 40_000
)

// read finds out what a file is by its content (nobody tells it a name) and reads it.
func read(file []byte) (kind, text string, err error) {
	if bytes.HasPrefix(file, []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}) {
		// A new Office file with a password is wrapped in the format of the old ones.
		if bytes.Contains(file, []byte("E\x00n\x00c\x00r\x00y\x00p\x00t\x00e\x00d\x00P\x00a\x00c\x00k\x00a\x00g\x00e\x00")) {
			return "", "", password
		}
		return "", "", old
	}
	if !bytes.HasPrefix(file, []byte("PK\x03\x04")) {
		return "", "", other
	}
	r, err := zip.NewReader(bytes.NewReader(file), int64(len(file)))
	if err != nil {
		return "", "", damaged
	}
	z := &archive{files: map[string]*zip.File{}, left: maxUnpacked}
	for _, f := range r.File {
		if name := partName(f.Name); z.files[name] == nil {
			z.files[name] = f
		}
	}
	if z.files["[content_types].xml"] == nil {
		return "", "", other
	}
	main := ""
	for _, r := range z.relations("") {
		if strings.HasSuffix(r.kind, "/officeDocument") {
			main = r.target
		}
	}
	if strings.HasSuffix(main, ".bin") {
		return "", "", old // .xlsb
	}
	root := ""
	err = z.walk(main, walker{start: func(name string, _ attributes) error {
		root = name
		return errStop
	}})
	switch {
	case err != nil:
		return "", "", err
	case root == "document":
		text, err = readWord(z, main)
		return "word", text, err
	case root == "workbook":
		text, err = readExcel(z, main)
		return "excel", text, err
	}
	return "", "", other
}

type archive struct {
	files map[string]*zip.File
	left  int64
}

func partName(s string) string {
	return strings.ToLower(strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(s, `\`, "/")), "/"))
}

func (z *archive) has(name string) bool { return z.files[partName(name)] != nil }

// counted is a part being unpacked, on the whole file's account.
type counted struct {
	io.Reader
	z *archive
}

func (c counted) Read(p []byte) (int, error) {
	n, err := c.Reader.Read(p)
	if c.z.left -= int64(n); c.z.left < 0 {
		return 0, large
	}
	return n, err
}

type attributes []xml.Attr

func (a attributes) get(name string) string {
	for _, x := range a {
		if x.Name.Local == name {
			return x.Value
		}
	}
	return ""
}

type walker struct {
	start func(name string, a attributes) error
	end   func(name string) error
	text  func(s []byte)
}

var (
	errStop = errors.New("enough")
	errSkip = errors.New("not this element")
)

// walk goes through a part's XML. Go's reader loads nothing from anywhere and knows no entities of the file's own; a file
// that declares any (Office never does) is not read at all.
func (z *archive) walk(name string, w walker) error {
	f := z.files[partName(name)]
	if f == nil {
		return damaged
	}
	if f.Flags&1 != 0 {
		return password
	}
	r, err := f.Open()
	if err != nil {
		return damaged
	}
	defer r.Close()
	d := xml.NewDecoder(counted{r, z})
	for {
		t, err := d.Token()
		if err == nil {
			switch t := t.(type) {
			case xml.StartElement:
				if err = w.start(t.Name.Local, t.Attr); err == errSkip {
					err = d.Skip()
				}
			case xml.EndElement:
				if w.end != nil {
					err = w.end(t.Name.Local)
				}
			case xml.CharData:
				if w.text != nil {
					w.text(t)
				}
			case xml.Directive:
				err = damaged
			}
		}
		if err == io.EOF || err == errStop {
			return nil
		}
		if err != nil {
			why := damaged
			errors.As(err, &why)
			return why
		}
	}
}

type relation struct {
	id, kind, target string
	external         bool
}

// relations of a part: what the ids in it stand for.
func (z *archive) relations(of string) (all []relation) {
	dir, base := path.Split(of)
	z.walk(dir+"_rels/"+base+".rels", walker{start: func(name string, a attributes) error {
		if name == "Relationship" {
			r := relation{a.get("Id"), a.get("Type"), a.get("Target"), a.get("TargetMode") == "External"}
			if !r.external && !strings.HasPrefix(r.target, "/") {
				r.target = dir + r.target
			}
			all = append(all, r)
		}
		return nil
	}})
	return all
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// lines bounds a text: maxText in all, and no line longer than a page.
func lines(s string) (text string, cut bool) {
	if cut = len(s) > maxText; cut {
		s = s[:lastBreak(s, maxText, '\n')]
	}
	var b strings.Builder
	for line := range strings.Lines(s) {
		for len(line) > maxLine {
			at := lastBreak(line, maxLine, ' ')
			b.WriteString(line[:at])
			b.WriteByte('\n')
			line = line[at:]
		}
		b.WriteString(line)
	}
	return b.String(), cut
}

func lastBreak(s string, most int, at byte) int {
	if i := strings.LastIndexByte(s[:most], at); i > most/2 {
		return i + 1
	}
	for !utf8.RuneStart(s[most]) {
		most--
	}
	return most
}

const cutNote = "This file is very long: only its first part is here."
