// Package main provides a lightweight native Windows PE launcher executable
// for the Tester application server and CLI.
//
// It locates the local Python runtime (bundled portable runtime or virtualenv)
// and seamlessly dispatches to `python.exe -m server.cli <args>`.
package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const (
	jobObjectExtendedLimitInfoClass = 9
	jobObjectLimitKillOnJobClose    = 0x00002000
	processSetQuota                 = 0x0100
	processTerminate                = 0x0001
)

type ioCounters struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobObjectExtendedLimitInformation struct {
	BasicLimitInformation jobObjectBasicLimitInformation
	IoInfo                ioCounters
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

var (
	kernel32                    = syscall.NewLazyDLL("kernel32.dll")
	procCreateJobObjectW        = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObj   = kernel32.NewProc("AssignProcessToJobObject")
)

func attachKillOnCloseJob(pid int) syscall.Handle {
	job, _, _ := procCreateJobObjectW.Call(0, 0)
	if job == 0 {
		return 0
	}
	var info jobObjectExtendedLimitInformation
	info.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose
	ok, _, _ := procSetInformationJobObject.Call(
		job,
		jobObjectExtendedLimitInfoClass,
		uintptr(unsafe.Pointer(&info)),
		unsafe.Sizeof(info),
	)
	if ok == 0 {
		syscall.CloseHandle(syscall.Handle(job))
		return 0
	}
	procHandle, err := syscall.OpenProcess(processSetQuota|processTerminate, false, uint32(pid))
	if err != nil {
		syscall.CloseHandle(syscall.Handle(job))
		return 0
	}
	defer syscall.CloseHandle(procHandle)
	assigned, _, _ := procAssignProcessToJobObj.Call(job, uintptr(procHandle))
	if assigned == 0 {
		syscall.CloseHandle(syscall.Handle(job))
		return 0
	}
	return syscall.Handle(job)
}

func main() {
	exePath, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error locating executable path: %v\n", err)
		os.Exit(1)
	}
	dir := filepath.Dir(exePath)

	// Restrict discovery strictly to the executable's own directory to prevent ancestor hijacking
	searchDirs := []string{dir}

	// Candidate python paths in order of preference:
	var candidates []string
	for _, d := range searchDirs {
		candidates = append(candidates,
			filepath.Join(d, "app", "runtime", "python.exe"),
			filepath.Join(d, "runtime", "python.exe"),
			filepath.Join(d, ".venv", "Scripts", "python.exe"),
		)
	}

	var pyExe string
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			pyExe = c
			break
		}
	}

	if pyExe == "" {
		if p, err := exec.LookPath("python.exe"); err == nil {
			pyExe = p
		} else {
			fmt.Fprintf(os.Stderr, "Error: Tester Python runtime not found in %s or system PATH.\n", dir)
			os.Exit(1)
		}
	}

	// Environment variable bootstrapping
	envMap := make(map[string]string)
	for _, env := range os.Environ() {
		parts := strings.SplitN(env, "=", 2)
		if len(parts) == 2 {
			envMap[strings.ToUpper(parts[0])] = parts[1]
		}
	}

	// Static directory auto-detection (Vite SPA frontend)
	if _, ok := envMap["TESTER_STATIC_DIR"]; !ok {
		for _, d := range searchDirs {
			staticCandidates := []string{
				filepath.Join(d, "app", "dist"),
				filepath.Join(d, "web", "app", "dist"),
			}
			found := false
			for _, sc := range staticCandidates {
				if info, err := os.Stat(sc); err == nil && info.IsDir() {
					os.Setenv("TESTER_STATIC_DIR", sc)
					found = true
					break
				}
			}
			if found {
				break
			}
		}
	}

	// Data directory auto-detection
	if _, ok := envMap["TESTER_DATA_DIR"]; !ok {
		for _, d := range searchDirs {
			localData := filepath.Join(d, "data")
			if info, err := os.Stat(localData); err == nil && info.IsDir() {
				os.Setenv("TESTER_DATA_DIR", localData)
				break
			}
		}
	}

	// Data encryption key auto-detection
	if _, ok := envMap["TESTER_DATA_KEY_FILE"]; !ok {
		dataDir := os.Getenv("TESTER_DATA_DIR")
		if dataDir == "" {
			dataDir = filepath.Join(dir, "data")
		}
		candidateKey := filepath.Join(dataDir, "data-key")
		if _, err := os.Stat(candidateKey); err == nil {
			os.Setenv("TESTER_DATA_KEY_FILE", candidateKey)
		}
	}

	// Configuration file auto-detection
	if _, ok := envMap["TESTER_CONFIG_FILE"]; !ok {
		for _, d := range searchDirs {
			configCandidates := []string{
				filepath.Join(d, "config", "tester.toml"),
				filepath.Join(d, "tester.toml"),
			}
			found := false
			for _, cc := range configCandidates {
				if _, err := os.Stat(cc); err == nil {
					os.Setenv("TESTER_CONFIG_FILE", cc)
					found = true
					break
				}
			}
			if found {
				break
			}
		}
	}

	// PYTHONPATH bootstrapping strictly within the executable directory
	var pythonPaths []string
	for _, d := range searchDirs {
		srcCandidates := []string{
			filepath.Join(d, "app", "src"),
			filepath.Join(d, "packages", "server", "src"),
		}
		for _, sc := range srcCandidates {
			if info, err := os.Stat(sc); err == nil && info.IsDir() {
				pythonPaths = append(pythonPaths, sc)
			}
		}
	}
	if len(pythonPaths) > 0 {
		os.Setenv("PYTHONPATH", strings.Join(pythonPaths, string(os.PathListSeparator)))
	}

	if os.Getenv("PYTHONUNBUFFERED") == "" {
		os.Setenv("PYTHONUNBUFFERED", "1")
	}

	args := append([]string{"-m", "server.cli"}, os.Args[1:]...)
	cmd := exec.Command(pyExe, args...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = os.Environ()

	if err := cmd.Start(); err != nil {
		fmt.Fprintf(os.Stderr, "Error starting Python runtime: %v\n", err)
		os.Exit(1)
	}
	if job := attachKillOnCloseJob(cmd.Process.Pid); job != 0 {
		defer syscall.CloseHandle(job)
	}
	if err := cmd.Wait(); err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			if status, ok := exitErr.Sys().(syscall.WaitStatus); ok {
				os.Exit(status.ExitStatus())
			}
			os.Exit(exitErr.ExitCode())
		}
		os.Exit(1)
	}
}
