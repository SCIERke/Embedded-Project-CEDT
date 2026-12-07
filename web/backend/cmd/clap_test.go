package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSendPhoto(t *testing.T) {
	var path, chat, photo string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, chat = r.URL.Path, r.FormValue("chat_id")
		if f, _, err := r.FormFile("photo"); err == nil {
			b, _ := io.ReadAll(f)
			photo = string(b)
		}
	}))
	defer srv.Close()
	if err := sendPhoto(srv.URL, "TOKEN", "42", []byte("jpeg")); err != nil {
		t.Fatal(err)
	}
	if path != "/botTOKEN/sendPhoto" || chat != "42" || photo != "jpeg" {
		t.Fatalf("got %q %q %q", path, chat, photo)
	}
}
