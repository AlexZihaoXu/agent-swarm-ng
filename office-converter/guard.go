package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

const (
	prSetDumpable   = 4
	prSetNoNewPrivs = 38
	seccompFilter   = 1 // SECCOMP_SET_MODE_FILTER
	allThreads      = 1 // SECCOMP_FILTER_FLAG_TSYNC
)

// Numbers Go's syscall package lacks: the audit architecture, then seccomp, process_vm_readv and process_vm_writev.
var numbers = map[string][4]uint32{
	"amd64": {0xc000003e, 317, 310, 311},
	"arm64": {0xc00000b7, 277, 270, 271},
}

// confine gives the process that reads one file its limits, and keeps others from looking into it.
func confine() error {
	// When the container's memory runs out, this process goes first, never the server.
	if err := os.WriteFile("/proc/self/oom_score_adj", []byte("1000"), 0); err != nil {
		return err
	}
	seconds := uint64(timeout.Seconds())
	for what, most := range map[int]uint64{syscall.RLIMIT_DATA: maxMemory, syscall.RLIMIT_CPU: seconds, syscall.RLIMIT_CORE: 0, syscall.RLIMIT_FSIZE: 0} {
		if err := syscall.Setrlimit(what, &syscall.Rlimit{Cur: most, Max: most}); err != nil {
			return err
		}
	}
	return private()
}

// private closes /proc/<pid> and tracing to other processes of the same account.
func private() error {
	if _, _, e := syscall.RawSyscall(syscall.SYS_PRCTL, prSetDumpable, 0, 0); e != 0 {
		return e
	}
	return nil
}

// noConnections takes from this program and all it starts the way to anywhere: the backend on the same network too.
// What listens already goes on. The container's network is the other wall.
func noConnections() error {
	if err := private(); err != nil {
		return err
	}
	if err := filter(allThreads); err != nil {
		return fmt.Errorf("system call filter: %w", err)
	}
	if _, err := net.Dial("tcp", "127.0.0.1"+address); !errors.Is(err, syscall.EPERM) {
		return errors.New("system call filter: connections are still possible")
	}
	return nil
}

func filter(flags uintptr) error {
	n, ok := numbers[runtime.GOARCH]
	if !ok {
		return errors.New("not known for " + runtime.GOARCH)
	}
	type instruction struct {
		code   uint16
		jt, jf uint8
		k      uint32
	}
	const (
		load, equal, atLeast, end = 0x20, 0x15, 0x35, 0x06
		kill, deny, allow         = 0x80000000, 0x00050000 | uint32(syscall.EPERM), 0x7fff0000
	)
	// Another architecture's calls (32 bits, x32) have other numbers: none are let through.
	p := []instruction{{load, 0, 0, 4}, {equal, 1, 0, n[0]}, {end, 0, 0, kill}, {load, 0, 0, 0}, {atLeast, 0, 1, 0x40000000}, {end, 0, 0, kill}}
	for _, call := range []uint32{syscall.SYS_SOCKET, syscall.SYS_CONNECT, syscall.SYS_BIND, syscall.SYS_PTRACE, n[2], n[3]} {
		p = append(p, instruction{equal, 0, 1, call}, instruction{end, 0, 0, deny})
	}
	p = append(p, instruction{end, 0, 0, allow})
	if _, _, e := syscall.RawSyscall6(syscall.SYS_PRCTL, prSetNoNewPrivs, 1, 0, 0, 0, 0); e != 0 {
		return e
	}
	program := struct {
		n uint16
		p *instruction
	}{uint16(len(p)), &p[0]}
	if _, _, e := syscall.RawSyscall(uintptr(n[1]), seccompFilter, flags, uintptr(unsafe.Pointer(&program))); e != 0 {
		return e
	}
	return nil
}
