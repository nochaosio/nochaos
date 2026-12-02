// Command probelab is a set of targets with known behavior for the synthetic
// probe tests (qa/synthetics/matrix.mjs). It runs next to the local stack
// (same Docker network, host name "lab"):
//
//	:8080  HTTP   /ok /status/{code} /redirect/{n} /slow/{ms} /auth/basic /auth/bearer
//	              /echo /json /maintenance /headers /big /head-only
//	:8443  HTTPS  the same routes, self-signed certificate for "lab" (expires in 10 days)
//	:3128  HTTP proxy (forward and CONNECT), credentials u:p
//	:1080  SOCKS5 proxy, no auth
//	:6379  "Redis": PING -> +PONG
//	:2525  "SMTP": 220 banner, EHLO -> 250, QUIT -> 221
//	:5353  DNS (UDP and TCP): lab.test A/AAAA/MX/TXT/CNAME, nx.test NXDOMAIN,
//	       refused.test REFUSED, silent.test no reply, empty.test NOERROR without answers
package main

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/ok", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") })
	mux.HandleFunc("/status/{code}", func(w http.ResponseWriter, r *http.Request) {
		c, _ := strconv.Atoi(r.PathValue("code"))
		w.WriteHeader(c)
	})
	mux.HandleFunc("/redirect/{n}", func(w http.ResponseWriter, r *http.Request) {
		n, _ := strconv.Atoi(r.PathValue("n"))
		if n <= 0 {
			io.WriteString(w, "landed")
			return
		}
		http.Redirect(w, r, fmt.Sprintf("/redirect/%d", n-1), http.StatusFound)
	})
	mux.HandleFunc("/slow/{ms}", func(w http.ResponseWriter, r *http.Request) {
		ms, _ := strconv.Atoi(r.PathValue("ms"))
		select {
		case <-time.After(time.Duration(ms) * time.Millisecond):
		case <-r.Context().Done():
		}
		io.WriteString(w, "slow ok")
	})
	mux.HandleFunc("/auth/basic", func(w http.ResponseWriter, r *http.Request) {
		if u, p, ok := r.BasicAuth(); !ok || u != "bob" || p != "s3cret" {
			w.Header().Set("WWW-Authenticate", "Basic")
			w.WriteHeader(401)
			return
		}
		io.WriteString(w, "hello bob")
	})
	mux.HandleFunc("/auth/bearer", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer t0k3n" {
			w.WriteHeader(403)
			return
		}
		io.WriteString(w, "token ok")
	})
	mux.HandleFunc("/echo", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"method": r.Method, "host": r.Host, "headers": r.Header, "body": string(b)})
	})
	mux.HandleFunc("/json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"status":"ok","version":"2.3"}`)
	})
	mux.HandleFunc("/maintenance", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "<h1>Down for maintenance</h1>")
	})
	mux.HandleFunc("/headers", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Version", "v2.3")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, "headers")
	})
	mux.HandleFunc("/big", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(strings.Repeat("a", 2<<20) + "END-MARKER"))
	})
	mux.HandleFunc("/head-only", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodHead {
			w.WriteHeader(405)
		}
	})

	go func() { log.Fatal(http.ListenAndServe(":8080", mux)) }()
	go func() {
		srv := &http.Server{Addr: ":8443", Handler: mux, TLSConfig: &tls.Config{Certificates: []tls.Certificate{selfSigned()}}}
		log.Fatal(srv.ListenAndServeTLS("", ""))
	}()
	go serveTCP(":3128", httpProxy)
	go serveTCP(":1080", socks5)
	go serveTCP(":6379", redis)
	go serveTCP(":2525", smtp)
	go dnsUDP(":5353")
	go serveTCP(":5353", dnsTCP)
	log.Print("probelab ready")
	select {}
}

func selfSigned() tls.Certificate {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "lab"}, DNSNames: []string{"lab"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(10 * 24 * time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, _ := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}

func serveTCP(addr string, h func(net.Conn)) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatal(err)
	}
	for {
		c, err := ln.Accept()
		if err != nil {
			continue
		}
		go func() { defer c.Close(); _ = c.SetDeadline(time.Now().Add(30 * time.Second)); h(c) }()
	}
}

func pipe(a, b net.Conn) {
	go func() { io.Copy(a, b); a.Close() }()
	io.Copy(b, a)
	b.Close()
}

func httpProxy(c net.Conn) {
	br := bufio.NewReader(c)
	req, err := http.ReadRequest(br)
	if err != nil {
		return
	}
	if req.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("u:p")) {
		io.WriteString(c, "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic\r\nContent-Length: 0\r\n\r\n")
		return
	}
	if req.Method == http.MethodConnect {
		up, err := net.Dial("tcp", req.Host)
		if err != nil {
			io.WriteString(c, "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
			return
		}
		io.WriteString(c, "HTTP/1.1 200 Connection established\r\n\r\n")
		pipe(c, up)
		return
	}
	req.RequestURI = ""
	req.Header.Del("Proxy-Authorization")
	req.Header.Set("Via", "1.1 probelab-proxy")
	resp, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		io.WriteString(c, "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
		return
	}
	defer resp.Body.Close()
	resp.Header.Set("X-Proxied-By", "probelab")
	resp.Write(c)
}

func socks5(c net.Conn) {
	buf := make([]byte, 262)
	if _, err := io.ReadFull(c, buf[:2]); err != nil || buf[0] != 5 {
		return
	}
	if _, err := io.ReadFull(c, buf[:buf[1]]); err != nil {
		return
	}
	c.Write([]byte{5, 0})
	if _, err := io.ReadFull(c, buf[:4]); err != nil || buf[1] != 1 {
		return
	}
	var host string
	switch buf[3] {
	case 1:
		io.ReadFull(c, buf[:4])
		host = net.IP(buf[:4]).String()
	case 3:
		io.ReadFull(c, buf[:1])
		n := int(buf[0])
		io.ReadFull(c, buf[:n])
		host = string(buf[:n])
	case 4:
		io.ReadFull(c, buf[:16])
		host = net.IP(buf[:16]).String()
	}
	io.ReadFull(c, buf[:2])
	port := binary.BigEndian.Uint16(buf[:2])
	up, err := net.Dial("tcp", net.JoinHostPort(host, strconv.Itoa(int(port))))
	if err != nil {
		c.Write([]byte{5, 5, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	c.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0})
	pipe(c, up)
}

func redis(c net.Conn) {
	r := bufio.NewReader(c)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		switch strings.ToUpper(strings.TrimSpace(line)) {
		case "PING":
			io.WriteString(c, "+PONG\r\n")
		case "INFO":
			io.WriteString(c, "$22\r\nredis_version:7.4.0\r\n\r\n")
		default:
			io.WriteString(c, "-ERR unknown command\r\n")
		}
	}
}

func smtp(c net.Conn) {
	io.WriteString(c, "220 lab ESMTP probelab\r\n")
	r := bufio.NewReader(c)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		cmd := strings.ToUpper(strings.TrimSpace(line))
		switch {
		case strings.HasPrefix(cmd, "EHLO"):
			io.WriteString(c, "250-lab\r\n250-STARTTLS\r\n250 OK\r\n")
		case cmd == "QUIT":
			io.WriteString(c, "221 bye\r\n")
			return
		default:
			io.WriteString(c, "500 unknown\r\n")
		}
	}
}

func answer(q []byte) []byte {
	var m dnsmessage.Message
	if m.Unpack(q) != nil || len(m.Questions) != 1 {
		return nil
	}
	qq := m.Questions[0]
	name := strings.ToLower(qq.Name.String())
	resp := dnsmessage.Message{Header: dnsmessage.Header{ID: m.ID, Response: true, Authoritative: true, RecursionAvailable: true}, Questions: m.Questions}
	h := dnsmessage.ResourceHeader{Name: qq.Name, Type: qq.Type, Class: dnsmessage.ClassINET, TTL: 60}
	switch name {
	case "silent.test.":
		return nil
	case "nx.test.":
		resp.RCode = dnsmessage.RCodeNameError
	case "refused.test.":
		resp.RCode = dnsmessage.RCodeRefused
	case "empty.test.":
	case "lab.test.":
		switch qq.Type {
		case dnsmessage.TypeA:
			resp.Answers = append(resp.Answers, dnsmessage.Resource{Header: h, Body: &dnsmessage.AResource{A: [4]byte{10, 10, 10, 10}}},
				dnsmessage.Resource{Header: h, Body: &dnsmessage.AResource{A: [4]byte{10, 10, 10, 11}}})
		case dnsmessage.TypeAAAA:
			resp.Answers = append(resp.Answers, dnsmessage.Resource{Header: h, Body: &dnsmessage.AAAAResource{AAAA: [16]byte{0x20, 0x01, 0x0d, 0xb8, 15: 1}}})
		case dnsmessage.TypeMX:
			mx, _ := dnsmessage.NewName("mail.lab.test.")
			resp.Answers = append(resp.Answers, dnsmessage.Resource{Header: h, Body: &dnsmessage.MXResource{Pref: 10, MX: mx}})
		case dnsmessage.TypeTXT:
			resp.Answers = append(resp.Answers, dnsmessage.Resource{Header: h, Body: &dnsmessage.TXTResource{TXT: []string{"v=spf1 -all"}}})
		}
	case "www.lab.test.":
		cn, _ := dnsmessage.NewName("lab.test.")
		resp.Answers = append(resp.Answers, dnsmessage.Resource{Header: dnsmessage.ResourceHeader{Name: qq.Name, Type: dnsmessage.TypeCNAME, Class: dnsmessage.ClassINET, TTL: 60}, Body: &dnsmessage.CNAMEResource{CNAME: cn}})
	default:
		resp.RCode = dnsmessage.RCodeNameError
	}
	out, _ := resp.Pack()
	return out
}

func dnsUDP(addr string) {
	pc, err := net.ListenPacket("udp", addr)
	if err != nil {
		log.Fatal(err)
	}
	buf := make([]byte, 1500)
	for {
		n, a, err := pc.ReadFrom(buf)
		if err != nil {
			continue
		}
		if out := answer(buf[:n]); out != nil {
			pc.WriteTo(out, a)
		}
	}
}

func dnsTCP(c net.Conn) {
	var lb [2]byte
	if _, err := io.ReadFull(c, lb[:]); err != nil {
		return
	}
	q := make([]byte, binary.BigEndian.Uint16(lb[:]))
	if _, err := io.ReadFull(c, q); err != nil {
		return
	}
	out := answer(q)
	if out == nil {
		time.Sleep(20 * time.Second)
		return
	}
	binary.BigEndian.PutUint16(lb[:], uint16(len(out)))
	c.Write(append(lb[:], out...))
}
