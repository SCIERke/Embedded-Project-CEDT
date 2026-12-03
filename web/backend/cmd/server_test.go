package main

import (
	"context"
	"net"
	"net/http"
	"testing"
	"time"
)

func TestShutdownEndsOpenStreams(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := newServer("", streamHandler(newHub()))
	go s.Serve(l)
	resp, err := http.Get("http://" + l.Addr().String()) // returns once the headers are flushed
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := s.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown with an open stream: %v", err)
	}
}
