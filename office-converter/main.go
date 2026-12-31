// The office converter turns a Word or Excel file into text for the backend's read_file (docs/agent-files.md). The files
// can be hostile, so it knows nothing else: no names, no agents, no keys, no network but the one it answers on. Each file
// is read by a process of its own (this program again), which ends at its limits of time and memory.
//
//	POST /   the body is the file; the answer {"kind":"word"|"excel","text":"…"} or {"error":"password"}
package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime/debug"
	"syscall"
	"time"
)

const (
	address   = ":3102"
	maxFile   = 32 << 20
	maxText   = 8 << 20
	maxAnswer = 2*maxText + 1<<10 // JSON writes a line break or a quote as two bytes
	// One file at a time. How long the next one waits for its turn: longer than one file can take.
	patience = 25 * time.Second
	receive  = 10 * time.Second
	timeout  = 20 * time.Second
	// What one file may use. The container allows a little more, so that the server always has room.
	maxMemory = 256 << 20
)

// trouble is why a file cannot be read, in one word. The backend has the sentences.
type trouble string

func (t trouble) Error() string { return string(t) }

const (
	password trouble = "password"
	damaged  trouble = "damaged"
	large    trouble = "large" // too large, or grows too large when unpacked
	slow     trouble = "slow"
	old      trouble = "old"  // .doc, .xls, .xlsb
	other    trouble = "kind" // neither Word nor Excel
	busy     trouble = "busy"
	failed   trouble = "failed"
)

type answer struct {
	Kind  string  `json:"kind,omitempty"`
	Text  string  `json:"text,omitempty"`
	Error trouble `json:"error,omitempty"`
}

func main() {
	log.SetFlags(0)
	switch mode := append(os.Args, "serve")[1]; mode {
	case "serve":
		log.Fatal(serve())
	case "health":
		client := http.Client{Timeout: 2 * time.Second}
		if r, err := client.Get("http://127.0.0.1" + address + "/health"); err != nil || r.StatusCode != 200 {
			os.Exit(1)
		}
	case "read":
		if err := confine(); err != nil {
			log.Fatal(err)
		}
		if err := write(os.Stdout, convert(os.Stdin)); err != nil {
			os.Exit(1)
		}
	default:
		log.Fatal("office-converter [serve | health]")
	}
}

func write(w io.Writer, a answer) error {
	e := json.NewEncoder(w)
	e.SetEscapeHTML(false)
	return e.Encode(a)
}

func serve() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	l, err := net.Listen("tcp", address)
	if err != nil {
		return err
	}
	// From here on this program and the processes it starts can only answer. Without that no file is read.
	if err := noConnections(); err != nil {
		return err
	}
	place := make(chan struct{}, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	mux.HandleFunc("POST /{$}", func(w http.ResponseWriter, r *http.Request) {
		began := time.Now()
		out, why := []byte(nil), busy
		select {
		case place <- struct{}{}:
			http.NewResponseController(w).SetReadDeadline(time.Now().Add(receive))
			out, why = run(r.Context(), self, http.MaxBytesReader(w, r.Body, maxFile))
			<-place
		case <-time.After(patience):
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if why != "" {
			write(w, answer{Error: why})
		} else {
			w.Write(out)
		}
		// How it went, and nothing about the file.
		log.Printf("read %s %d ms", map[bool]string{true: "ended", false: string(why)}[why == ""], time.Since(began).Milliseconds())
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8 << 10}
	stop, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	go func() {
		<-stop.Done()
		os.Exit(0)
	}()
	log.Print("ready")
	return server.Serve(l)
}

// run reads one file in a process of its own and gives its answer, or why there is none.
func run(ctx context.Context, self string, file io.Reader) ([]byte, trouble) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, self, "read")
	body := &watched{Reader: file}
	cmd.Stdin, cmd.Env = body, []string{}
	cmd.WaitDelay = time.Second
	pipe, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return nil, failed
	}
	out, _ := io.ReadAll(io.LimitReader(pipe, maxAnswer+1))
	if len(out) > maxAnswer {
		cancel()
	}
	err = cmd.Wait()
	var over *http.MaxBytesError
	switch {
	case errors.As(body.err, &over), len(out) > maxAnswer:
		return nil, large
	case body.err != nil:
		return nil, failed // it did not arrive whole
	case ctx.Err() != nil:
		return nil, slow
	case cmd.ProcessState.ExitCode() == 1:
		return nil, failed
	case err != nil:
		return nil, large // ended by its memory limit: everything else is answered in words
	}
	return out, ""
}

// watched remembers why the file stopped arriving.
type watched struct {
	io.Reader
	err error
}

func (w *watched) Read(p []byte) (int, error) {
	n, err := w.Reader.Read(p)
	if err != nil && err != io.EOF {
		w.err = err
	}
	return n, err
}

func convert(in io.Reader) (a answer) {
	debug.SetMemoryLimit(maxMemory * 3 / 4)
	defer func() {
		if recover() != nil {
			a = answer{Error: damaged}
		}
	}()
	file, err := io.ReadAll(in)
	if err != nil {
		return answer{Error: failed}
	}
	kind, text, err := read(file)
	if err != nil {
		why := damaged
		errors.As(err, &why)
		return answer{Error: why}
	}
	return answer{Kind: kind, Text: text}
}
