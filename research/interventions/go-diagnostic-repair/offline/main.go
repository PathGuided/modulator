// Run a cross-compiled Go test as an unprivileged WASI guest. Only this
// trusted runner is built for the host platform.
package main

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

const outputLimit = 256 << 10

type output struct {
	bytes.Buffer
	cancel   context.CancelFunc
	overflow bool
}

func (out *output) Write(p []byte) (int, error) {
	if out.Len()+len(p) > outputLimit {
		out.overflow = true
		out.cancel()
		return 0, fmt.Errorf("output cap")
	}
	return out.Buffer.Write(p)
}

func run() int {
	ctx := context.Background()
	config := wazero.NewRuntimeConfigInterpreter().
		WithMemoryLimitPages(1024). // 64 MiB linear memory
		WithCloseOnContextDone(true)
	runtime := wazero.NewRuntimeWithConfig(ctx, config)
	defer runtime.Close(ctx)
	if _, err := wasi_snapshot_preview1.Instantiate(ctx, runtime); err != nil {
		return 2
	}
	binary, err := os.ReadFile(os.Args[1])
	if err != nil {
		return 2
	}
	module, err := runtime.CompileModule(ctx, binary)
	if err != nil {
		return 2
	}

	// Only interrupt guest execution. Leave compilation and model work alone.
	guest, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out := &output{cancel: cancel}
	// WASI defaults: no preopened directories, environment, stdin or sockets.
	options := wazero.NewModuleConfig().
		WithArgs(append([]string{"suite.test"}, os.Args[2:]...)...).
		WithStdout(out).WithStderr(out)
	_, err = runtime.InstantiateModule(guest, module, options)
	switch {
	case out.overflow:
		return 3
	case guest.Err() != nil:
		return 4
	case err != nil:
		return 1
	}
	if _, err := os.Stdout.Write(out.Bytes()); err != nil {
		return 2
	}
	return 0
}

func main() {
	if len(os.Args) < 2 {
		os.Exit(2)
	}
	os.Exit(run())
}
