// VaaniSign backend — Go half (stdlib only).
//
// ONE backend, two parts running together:
//   Go     (this file, port 8000) = public API + static server.
//   Python (../python, port 8001) = ML service; WLASL dataset + ASL model
//                                   training live there.
// Go serves the frontend and sign APIs, and reverse-proxies /api/ml/* to
// the Python ML service (PYTHON_BACKEND_URL env, default
// http://127.0.0.1:8001).
//
// Usage:  go run ./backend/go        (PORT env, default 8000)
package main

import (
	"encoding/json"
	"log"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

var (
	repoRoot      string
	lexicon        map[string]json.RawMessage
	fingerspelling map[string]json.RawMessage
	wordRe        = regexp.MustCompile(`[A-Za-z0-9']+`)
)

type assetsFile struct {
	Lexicon        map[string]json.RawMessage `json:"lexicon"`
	Fingerspelling map[string]json.RawMessage `json:"fingerspelling"`
}

var mimeOverrides = map[string]string{
	".glb":         "model/gltf-binary",
	".js":          "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".png":         "image/png",
	".html":        "text/html; charset=utf-8",
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		http.Error(w, `{"error":"encode failed"}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

// translate does a simple word -> gloss mapping: uppercase words matched
// against lexicon keys, including hyphen variants (e.g. "thank you" ->
// THANK-YOU); unknown words are fingerspelled letter by letter.
func translate(text string) []string {
	words := wordRe.FindAllString(strings.ToUpper(text), -1)
	glosses := []string{}
	for i := 0; i < len(words); {
		if i+1 < len(words) {
			pair := words[i] + "-" + words[i+1]
			if _, ok := lexicon[pair]; ok {
				glosses = append(glosses, pair)
				i += 2
				continue
			}
		}
		word := words[i]
		if _, ok := lexicon[word]; ok {
			glosses = append(glosses, word)
		} else {
			for _, ch := range word {
				letter := string(ch)
				if _, ok := fingerspelling[letter]; ok {
					glosses = append(glosses, letter)
				}
			}
		}
		i++
	}
	return glosses
}

func sortedKeys(m map[string]json.RawMessage) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

var pythonBackendURL string

// mlProxy reverse-proxies /api/ml/* to the Python ML service, path intact.
func mlProxy() http.Handler {
	target, err := url.Parse(pythonBackendURL)
	if err != nil {
		log.Fatalf("PYTHON_BACKEND_URL: %v", err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		writeJSON(w, http.StatusBadGateway, map[string]string{
			"error": "python ML service unreachable", "target": pythonBackendURL,
		})
	}
	return proxy
}

func pythonReachable() bool {
	client := &http.Client{Timeout: 500 * time.Millisecond}
	resp, err := client.Get(pythonBackendURL + "/api/ml/health")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok", "backend": "go",
		"python_ml": pythonReachable(),
	})
}

func signsHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"glosses":        sortedKeys(lexicon),
		"fingerspelling": sortedKeys(fingerspelling),
		"counts": map[string]int{
			"lexicon":        len(lexicon),
			"fingerspelling": len(fingerspelling),
			"total":          len(lexicon) + len(fingerspelling),
		},
	})
}

func signHandler(w http.ResponseWriter, r *http.Request) {
	gloss := strings.ToUpper(strings.TrimPrefix(r.URL.Path, "/api/signs/"))
	if pose, ok := lexicon[gloss]; ok {
		writeJSON(w, http.StatusOK, map[string]any{"gloss": gloss, "pose": pose})
		return
	}
	if pose, ok := fingerspelling[gloss]; ok {
		writeJSON(w, http.StatusOK, map[string]any{"gloss": gloss, "pose": pose})
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{
		"error": "unknown gloss", "gloss": gloss,
	})
}

func translateHandler(w http.ResponseWriter, r *http.Request) {
	text := r.URL.Query().Get("text")
	writeJSON(w, http.StatusOK, map[string]any{
		"text": text, "glosses": translate(text),
	})
}

func staticHandler(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if rel == "" || rel == "." {
		rel = "index.html"
	}
	target := filepath.Join(repoRoot, filepath.FromSlash(rel))
	// Path traversal protection: must stay inside the repo root.
	if target != repoRoot && !strings.HasPrefix(target, repoRoot+string(os.PathSeparator)) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return
	}
	if info, err := os.Stat(target); err == nil && info.IsDir() {
		target = filepath.Join(target, "index.html")
	}
	data, err := os.ReadFile(target)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error": "not found", "path": r.URL.Path,
		})
		return
	}
	ext := strings.ToLower(filepath.Ext(target))
	ctype, ok := mimeOverrides[ext]
	if !ok {
		ctype = mime.TypeByExtension(ext)
		if ctype == "" {
			ctype = "application/octet-stream"
		}
	}
	w.Header().Set("Content-Type", ctype)
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = w.Write(data)
}


func main() {
	// Repo root is two levels up from this file's directory at runtime:
	// backend/go/main.go -> repo root. When run via `go run ./backend/go`
	// from the repo root, the working directory is the repo root.
	if env := os.Getenv("VAANISIGN_ROOT"); env != "" {
		repoRoot = env
	} else if wd, err := os.Getwd(); err == nil {
		repoRoot = wd
	}
	abs, err := filepath.Abs(repoRoot)
	if err != nil {
		log.Fatalf("repo root: %v", err)
	}
	repoRoot = abs

	raw, err := os.ReadFile(filepath.Join(repoRoot, "js", "isl-assets.json"))
	if err != nil {
		log.Fatalf("read isl-assets.json: %v", err)
	}
	var assets assetsFile
	if err := json.Unmarshal(raw, &assets); err != nil {
		log.Fatalf("parse isl-assets.json: %v", err)
	}
	lexicon = assets.Lexicon
	fingerspelling = assets.Fingerspelling

	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", healthHandler)
	mux.HandleFunc("/api/signs", signsHandler)
	mux.HandleFunc("/api/signs/", signHandler)
	mux.HandleFunc("/api/translate", translateHandler)
	pythonBackendURL = os.Getenv("PYTHON_BACKEND_URL")
	if pythonBackendURL == "" {
		pythonBackendURL = "http://127.0.0.1:8001"
	}
	mux.Handle("/api/ml/", mlProxy())
	mux.HandleFunc("/", staticHandler)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8000"
	}
	log.Printf("VaaniSign Go backend on http://0.0.0.0:%s (root: %s, Python ML: %s)", port, repoRoot, pythonBackendURL)
	log.Fatal(http.ListenAndServe("0.0.0.0:"+port, mux))
}
