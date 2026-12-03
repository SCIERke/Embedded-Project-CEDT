package main

import (
	"context"
	"net"
	"net/http"
)

// newServer cancels every request context on Shutdown: live streams never finish by themselves,
// so without this Shutdown waits for its full timeout and fails.
func newServer(addr string, handler http.Handler) *http.Server {
	ctx, cancel := context.WithCancel(context.Background())
	s := &http.Server{Addr: addr, Handler: handler, BaseContext: func(net.Listener) context.Context { return ctx }}
	s.RegisterOnShutdown(cancel)
	return s
}
