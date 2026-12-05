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
)

func main() {
	exePath, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error locating executable path: %v\n", err)
		os.Exit(1)
	}
	dir := filepath.Dir(exePath)

	// Build search directories (current directory and up to 4 parent levels)
	searchDirs := []string{dir}
	curr := dir
	for i := 0; i < 4; i++ {
		p := filepath.Dir(curr)
		if p == curr {
			break
		}
		searchDirs = append(searchDirs, p)
		curr = p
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

	// PYTHONPATH bootstrapping for monorepo development & portable packages
	var pythonPaths []string
	for _, d := range searchDirs {
		srcCandidates := []string{
			filepath.Join(d, "packages", "server", "src"),
			filepath.Join(d, "app", "src"),
		}
		for _, sc := range srcCandidates {
			if info, err := os.Stat(sc); err == nil && info.IsDir() {
				pythonPaths = append(pythonPaths, sc)
			}
		}
	}
	if existingPyPath := os.Getenv("PYTHONPATH"); existingPyPath != "" {
		pythonPaths = append(pythonPaths, existingPyPath)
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

	if err := cmd.Run(); err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			if status, ok := exitErr.Sys().(syscall.WaitStatus); ok {
				os.Exit(status.ExitStatus())
			}
			os.Exit(exitErr.ExitCode())
		}
		os.Exit(1)
	}
}
