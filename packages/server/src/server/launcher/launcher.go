// Package main provides a lightweight native Windows PE launcher executable
// for the Tester application server and CLI.
//
// It locates the local Python runtime (bundled portable runtime or virtualenv)
// and seamlessly dispatches to `python.exe -m server.cli <args>`.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

type installManifest struct {
	DataDir string `json:"data_dir"`
	KeyFile string `json:"key_file"`
}

func readInstallManifest(dir string) *installManifest {
	raw, err := os.ReadFile(filepath.Join(dir, "install-manifest.json"))
	if err != nil {
		return nil
	}
	// Tolerate UTF-8 BOM written by Windows PowerShell 5.1 Set-Content -Encoding UTF8.
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	var m installManifest
	if json.Unmarshal(raw, &m) != nil {
		return nil
	}
	return &m
}

type releaseState struct {
	Active          string `json:"active"`
	Previous        string `json:"previous"`
	LastKnownGood   string `json:"last_known_good"`
	Pending         string `json:"pending"`
	BootAttempts    int    `json:"boot_attempts"`
	MaxBootAttempts int    `json:"max_boot_attempts"`
}

func sweepOldLauncherBackups(dir string) {
	for _, pattern := range []string{"tester.exe.*.old", "harsha.exe.*.old"} {
		matches, err := filepath.Glob(filepath.Join(dir, pattern))
		if err != nil {
			continue
		}
		for _, m := range matches {
			_ = os.Remove(m)
		}
	}
}

func isValidReleaseID(id string) bool {
	if id == "" || strings.Contains(id, "..") || strings.ContainsAny(id, `/\:`) {
		return false
	}
	return true
}

func isUpdateCommand(args []string) bool {
	if len(args) == 0 {
		return false
	}
	return args[0] == "update" || args[0] == "--update" || args[0] == "--patch"
}

func resolveActiveReleaseDir(dir string, bumpBoot bool) string {
	statePath := filepath.Join(dir, "release-state.json")
	if raw, err := os.ReadFile(statePath); err == nil {
		raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
		var st releaseState
		if json.Unmarshal(raw, &st) == nil && isValidReleaseID(st.Active) {
			// Boot-loop protection: if a pending release keeps failing before promoting, revert automatically.
			if bumpBoot && st.Pending != "" && st.Pending == st.Active && isValidReleaseID(st.LastKnownGood) && st.LastKnownGood != st.Active {
				maxAttempts := st.MaxBootAttempts
				if maxAttempts <= 0 {
					maxAttempts = 2
				}
				if st.BootAttempts >= maxAttempts {
					st.Active = st.LastKnownGood
					st.Pending = ""
					st.BootAttempts = 0
				} else {
					st.BootAttempts++
				}
				if updated, mErr := json.MarshalIndent(st, "", "  "); mErr == nil {
					tmp := statePath + ".tmp"
					if os.WriteFile(tmp, append(updated, '\n'), 0644) == nil {
						_ = os.Rename(tmp, statePath)
					}
				}
			}
			relDir := filepath.Join(dir, "releases", st.Active)
			if info, sErr := os.Stat(filepath.Join(relDir, "app")); sErr == nil && info.IsDir() {
				return relDir
			}
		}
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "current.txt")); err == nil {
		id := strings.TrimSpace(string(raw))
		if isValidReleaseID(id) {
			relDir := filepath.Join(dir, "releases", id)
			if info, sErr := os.Stat(filepath.Join(relDir, "app")); sErr == nil && info.IsDir() {
				return relDir
			}
		}
	}
	return dir
}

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
	sweepOldLauncherBackups(dir)
	activeRoot := resolveActiveReleaseDir(dir, !isUpdateCommand(os.Args[1:]))
	searchDirs := []string{activeRoot}
	if activeRoot != dir {
		searchDirs = append(searchDirs, dir)
	}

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

	// Release identity file auto-detection
	if _, ok := envMap["TESTER_RELEASE_INFO_FILE"]; !ok {
		for _, d := range searchDirs {
			candidateInfo := filepath.Join(d, "release-info.json")
			if _, err := os.Stat(candidateInfo); err == nil {
				os.Setenv("TESTER_RELEASE_INFO_FILE", candidateInfo)
				break
			}
		}
	}

	// Data directory auto-detection (env -> install-manifest.json -> local ./data)
	manifest := readInstallManifest(dir)
	if _, ok := envMap["HARSHA_DATA_DIR"]; ok {
		if _, tok := envMap["TESTER_DATA_DIR"]; !tok {
			envMap["TESTER_DATA_DIR"] = envMap["HARSHA_DATA_DIR"]
		}
	}
	if _, ok := envMap["TESTER_DATA_DIR"]; !ok {
		if manifest != nil && manifest.DataDir != "" {
			os.Setenv("TESTER_DATA_DIR", manifest.DataDir)
			envMap["TESTER_DATA_DIR"] = manifest.DataDir
		} else {
			for _, d := range searchDirs {
				localData := filepath.Join(d, "data")
				if info, err := os.Stat(localData); err == nil && info.IsDir() {
					os.Setenv("TESTER_DATA_DIR", localData)
					envMap["TESTER_DATA_DIR"] = localData
					break
				}
			}
		}
	}

	// Data encryption key auto-detection (env -> install-manifest.json -> <dataDir>/data-key)
	if _, ok := envMap["HARSHA_DATA_KEY_FILE"]; ok {
		if _, tok := envMap["TESTER_DATA_KEY_FILE"]; !tok {
			os.Setenv("TESTER_DATA_KEY_FILE", envMap["HARSHA_DATA_KEY_FILE"])
			envMap["TESTER_DATA_KEY_FILE"] = envMap["HARSHA_DATA_KEY_FILE"]
		}
	}
	if _, ok := envMap["TESTER_DATA_KEY_FILE"]; !ok {
		if manifest != nil && manifest.KeyFile != "" {
			if _, err := os.Stat(manifest.KeyFile); err == nil {
				os.Setenv("TESTER_DATA_KEY_FILE", manifest.KeyFile)
			}
		}
		if os.Getenv("TESTER_DATA_KEY_FILE") == "" {
			dataDir := envMap["TESTER_DATA_DIR"]
			if dataDir == "" {
				dataDir = filepath.Join(dir, "data")
			}
			candidateKey := filepath.Join(dataDir, "data-key")
			if _, err := os.Stat(candidateKey); err == nil {
				os.Setenv("TESTER_DATA_KEY_FILE", candidateKey)
			}
		}
	}

	// Configuration file auto-detection (<dataDir>/tester.toml -> install config)
	_, hasHarshaCfg := envMap["HARSHA_CONFIG_FILE"]
	_, hasTesterCfg := envMap["TESTER_CONFIG_FILE"]
	if !hasHarshaCfg && !hasTesterCfg {
		found := false
		if dataDir := envMap["TESTER_DATA_DIR"]; dataDir != "" {
			dataCfg := filepath.Join(dataDir, "tester.toml")
			if _, err := os.Stat(dataCfg); err == nil {
				os.Setenv("TESTER_CONFIG_FILE", dataCfg)
				found = true
			}
		}
		if !found {
			for _, d := range searchDirs {
				configCandidates := []string{
					filepath.Join(d, "config", "tester.toml"),
					filepath.Join(d, "tester.toml"),
				}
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
