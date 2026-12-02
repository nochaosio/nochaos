package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v3"
)

// Configuration as code (docs/config-as-code.md): every configuration of an
// account (dashboards, alert rules, SLOs, probes, ...) as Kubernetes-style
// YAML or JSON documents. This file is the format: parsing, rendering, the
// field-level diff and the JSON Schema. config_kinds.go maps each kind to its
// table and its existing validation; config_routes.go is the HTTP side (export,
// plan, apply).

const (
	configAPIVersion = "nochaos.io/v1"
	// configMaxBody bounds a plan or apply request (a whole account fits).
	configMaxBody = 8 << 20
	// configMaxDocs bounds the documents of one request.
	configMaxDocs = 2000
	// configMaxChanges bounds the field changes listed per resource.
	configMaxChanges = 100
)

// configName is metadata.name: a stable slug, unique per kind.
var configName = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// configMeta is the metadata of a document. Labels and annotations are kept
// by the client (they are not stored): they help organise files.
type configMeta struct {
	Name        string            `json:"name"`
	Labels      map[string]string `json:"labels,omitempty"`
	Annotations map[string]string `json:"annotations,omitempty"`
}

// configEnvelope is one document as it is written and read.
type configEnvelope struct {
	APIVersion string          `json:"apiVersion"`
	Kind       string          `json:"kind"`
	Metadata   configMeta      `json:"metadata"`
	Spec       json.RawMessage `json:"spec"`
}

// configDoc is a parsed document: its position in the input (1-based), its
// kind and name, and its spec still as JSON (decoded by the kind).
type configDoc struct {
	Index int
	Kind  string
	Name  string
	Spec  json.RawMessage
}

// configError is one problem of a document, as the API answers it.
type configError struct {
	Document int    `json:"document,omitempty"` // 1-based position in the input; 0 = the request
	Kind     string `json:"kind,omitempty"`
	Name     string `json:"name,omitempty"`
	Field    string `json:"field,omitempty"`
	Message  string `json:"message"`
}

func (e configError) Error() string {
	var b strings.Builder
	if e.Document > 0 {
		fmt.Fprintf(&b, "document %d", e.Document)
		if e.Kind != "" {
			fmt.Fprintf(&b, " (%s %q)", e.Kind, e.Name)
		}
		b.WriteString(": ")
	}
	if e.Field != "" {
		b.WriteString(e.Field + ": ")
	}
	b.WriteString(e.Message)
	return b.String()
}

// parseConfig reads a document in format (yaml or json; empty guesses from
// the first character): one resource, a YAML stream of them (---), a list
// ({"items": [...]}, kind List optional) or a JSON array.
func parseConfig(format, text string) ([]configDoc, []configError) {
	format = strings.ToLower(strings.TrimSpace(format))
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return nil, []configError{{Message: "the document is empty"}}
	}
	if format == "" {
		format = "yaml"
		if trimmed[0] == '{' || trimmed[0] == '[' {
			format = "json"
		}
	}
	var raws []any
	switch format {
	case "json":
		dec := json.NewDecoder(strings.NewReader(trimmed))
		dec.UseNumber()
		var v any
		if err := dec.Decode(&v); err != nil {
			return nil, []configError{{Message: "invalid JSON: " + err.Error()}}
		}
		if dec.More() {
			return nil, []configError{{Message: "invalid JSON: more than one value; wrap the resources in {\"items\": [...]}"}}
		}
		raws = []any{v}
	case "yaml", "yml":
		dec := yaml.NewDecoder(strings.NewReader(text))
		for {
			var v any
			err := dec.Decode(&v)
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, []configError{{Document: len(raws) + 1, Message: "invalid YAML: " + strings.TrimPrefix(err.Error(), "yaml: ")}}
			}
			if v != nil {
				raws = append(raws, v)
			}
		}
	default:
		return nil, []configError{{Message: "format must be yaml or json"}}
	}
	// Flatten lists and arrays.
	var items []any
	for _, v := range raws {
		switch x := v.(type) {
		case []any:
			items = append(items, x...)
		case map[string]any:
			if list, ok := x["items"].([]any); ok && (x["kind"] == nil || x["kind"] == "List") && x["spec"] == nil {
				items = append(items, list...)
				continue
			}
			items = append(items, x)
		default:
			items = append(items, v)
		}
	}
	if len(items) > configMaxDocs {
		return nil, []configError{{Message: fmt.Sprintf("at most %d resources per document", configMaxDocs)}}
	}
	var docs []configDoc
	var errs []configError
	seen := map[string]int{}
	for i, v := range items {
		d, err := envelopeOf(i+1, v)
		if err != nil {
			errs = append(errs, *err)
			continue
		}
		key := configNamespace(d.Kind) + "/" + d.Name
		if first, dup := seen[key]; dup {
			errs = append(errs, configError{Document: d.Index, Kind: d.Kind, Name: d.Name, Field: "metadata.name",
				Message: fmt.Sprintf("the name is already used by document %d", first)})
			continue
		}
		seen[key] = d.Index
		docs = append(docs, d)
	}
	return docs, errs
}

// envelopeOf checks the envelope of one resource.
func envelopeOf(index int, v any) (configDoc, *configError) {
	m, ok := v.(map[string]any)
	if !ok {
		return configDoc{}, &configError{Document: index, Message: "a resource must be an object with apiVersion, kind, metadata and spec"}
	}
	raw, err := json.Marshal(normalizeYAML(m))
	if err != nil {
		return configDoc{}, &configError{Document: index, Message: "cannot read the resource: " + err.Error()}
	}
	var env configEnvelope
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&env); err != nil {
		return configDoc{}, &configError{Document: index, Message: jsonProblem(err)}
	}
	fail := func(field, msg string) (configDoc, *configError) {
		return configDoc{}, &configError{Document: index, Kind: env.Kind, Name: env.Metadata.Name, Field: field, Message: msg}
	}
	if env.APIVersion != configAPIVersion {
		return fail("apiVersion", fmt.Sprintf("must be %s", configAPIVersion))
	}
	if configKindOf(env.Kind) == nil {
		return fail("kind", "unknown kind; one of "+strings.Join(configKindNames(), ", "))
	}
	if !configKindOf(env.Kind).validName(env.Metadata.Name) {
		return fail("metadata.name", "must be 1 to 63 lowercase letters, digits and -, starting and ending with a letter or digit")
	}
	if len(env.Spec) == 0 || string(env.Spec) == "null" {
		return fail("spec", "is required")
	}
	return configDoc{Index: index, Kind: env.Kind, Name: env.Metadata.Name, Spec: env.Spec}, nil
}

// normalizeYAML turns what the YAML decoder may produce (map[any]any for
// non-string keys) into what encoding/json accepts.
func normalizeYAML(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, e := range x {
			out[k] = normalizeYAML(e)
		}
		return out
	case map[any]any:
		out := make(map[string]any, len(x))
		for k, e := range x {
			out[fmt.Sprint(k)] = normalizeYAML(e)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, e := range x {
			out[i] = normalizeYAML(e)
		}
		return out
	}
	return v
}

// jsonProblem says what is wrong with a spec in user terms.
func jsonProblem(err error) string {
	var te *json.UnmarshalTypeError
	if errors.As(err, &te) {
		field := te.Field
		if field == "" {
			field = "value"
		}
		return fmt.Sprintf("%s must be %s, not %s", field, jsonTypeName(te.Type), te.Value)
	}
	msg := strings.TrimPrefix(err.Error(), "json: ")
	return msg
}

func jsonTypeName(t reflect.Type) string {
	switch t.Kind() {
	case reflect.String:
		return "a string"
	case reflect.Bool:
		return "true or false"
	case reflect.Int, reflect.Int64, reflect.Int32:
		return "an integer"
	case reflect.Float64, reflect.Float32:
		return "a number"
	case reflect.Slice:
		return "a list"
	case reflect.Map, reflect.Struct:
		return "an object"
	}
	return t.String()
}

// decodeSpec reads a document's spec into v (which may hold defaults),
// refusing unknown fields so a typo does not pass silently.
func decodeSpec(raw json.RawMessage, v any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New(jsonProblem(err))
	}
	return nil
}

// ---- rendering --------------------------------------------------------------

// configResource is a resource to render: its spec in canonical form.
type configResource struct {
	Kind string
	Name string
	Spec any
}

// envelopeJSON is the document of r, fields in the conventional order.
func envelopeJSON(r configResource) ([]byte, error) {
	spec, err := marshalPlain(r.Spec)
	if err != nil {
		return nil, err
	}
	return marshalPlain(configEnvelope{APIVersion: configAPIVersion, Kind: r.Kind, Metadata: configMeta{Name: r.Name}, Spec: spec})
}

// marshalPlain is json.Marshal without HTML escaping: a rule's op stays ">",
// not ">", in a file people read.
func marshalPlain(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}

// renderConfig writes resources as YAML (a --- stream) or JSON (one object
// when single, else {"apiVersion", "kind": "List", "items"}).
func renderConfig(format string, list []configResource, single bool) ([]byte, error) {
	if format == "json" {
		items := make([]json.RawMessage, 0, len(list))
		for _, r := range list {
			b, err := envelopeJSON(r)
			if err != nil {
				return nil, err
			}
			items = append(items, b)
		}
		var v any = map[string]any{"apiVersion": configAPIVersion, "kind": "List", "items": items}
		if single && len(items) == 1 {
			v = items[0]
		}
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		if err := enc.Encode(v); err != nil {
			return nil, err
		}
		return buf.Bytes(), nil
	}
	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	for _, r := range list {
		b, err := envelopeJSON(r)
		if err != nil {
			return nil, err
		}
		// JSON is YAML: decoding it into a node keeps the field order.
		var node yaml.Node
		if err := yaml.Unmarshal(b, &node); err != nil {
			return nil, err
		}
		blockStyle(&node)
		if err := enc.Encode(&node); err != nil {
			return nil, err
		}
	}
	if err := enc.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// blockStyle turns the flow style of a node read from JSON into block style,
// with multi-line strings as literal blocks.
func blockStyle(n *yaml.Node) {
	switch n.Kind {
	case yaml.ScalarNode:
		n.Style = 0
		if n.Tag == "!!str" && strings.Contains(n.Value, "\n") && !strings.ContainsAny(n.Value, "\t\r") && n.Value == strings.TrimRight(n.Value, " ") {
			n.Style = yaml.LiteralStyle
		}
	case yaml.MappingNode, yaml.SequenceNode:
		n.Style = 0
	}
	for _, c := range n.Content {
		blockStyle(c)
	}
}

// ---- diff -------------------------------------------------------------------

// configChange is one field that differs between what is stored and what the
// document asks for. From is absent on an added field, To on a removed one.
type configChange struct {
	Path string `json:"path"`
	From any    `json:"from,omitempty"`
	To   any    `json:"to,omitempty"`
}

// generic turns a spec into plain JSON values (maps, slices, float64, ...).
func generic(v any) any {
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	var out any
	_ = json.Unmarshal(b, &out)
	return out
}

// diffSpecs lists the fields that differ between two specs.
func diffSpecs(from, to any) []configChange {
	var out []configChange
	diffValues("", generic(from), generic(to), &out)
	if len(out) > configMaxChanges {
		n := len(out)
		out = append(out[:configMaxChanges], configChange{Path: "...", To: fmt.Sprintf("%d more changes", n-configMaxChanges)})
	}
	return out
}

func joinPath(base, key string) string {
	if base == "" {
		return key
	}
	return base + "." + key
}

func diffValues(path string, a, b any, out *[]configChange) {
	switch x := a.(type) {
	case map[string]any:
		if y, ok := b.(map[string]any); ok {
			keys := make([]string, 0, len(x)+len(y))
			for k := range x {
				keys = append(keys, k)
			}
			for k := range y {
				if _, dup := x[k]; !dup {
					keys = append(keys, k)
				}
			}
			sort.Strings(keys)
			for _, k := range keys {
				av, aok := x[k]
				bv, bok := y[k]
				switch {
				case !aok:
					*out = append(*out, configChange{Path: joinPath(path, k), To: clipValue(bv)})
				case !bok:
					*out = append(*out, configChange{Path: joinPath(path, k), From: clipValue(av)})
				default:
					diffValues(joinPath(path, k), av, bv, out)
				}
			}
			return
		}
	case []any:
		if y, ok := b.([]any); ok {
			for i := 0; i < len(x) || i < len(y); i++ {
				p := path + "[" + strconv.Itoa(i) + "]"
				switch {
				case i >= len(x):
					*out = append(*out, configChange{Path: p, To: clipValue(y[i])})
				case i >= len(y):
					*out = append(*out, configChange{Path: p, From: clipValue(x[i])})
				default:
					diffValues(p, x[i], y[i], out)
				}
			}
			return
		}
	}
	if !reflect.DeepEqual(a, b) {
		if path == "" {
			path = "spec"
		}
		*out = append(*out, configChange{Path: path, From: clipValue(a), To: clipValue(b)})
	}
}

// clipValue keeps long strings in a diff readable.
func clipValue(v any) any {
	if s, ok := v.(string); ok && len(s) > 200 {
		return s[:200] + "..."
	}
	return v
}

// ---- JSON Schema --------------------------------------------------------------

// jsonSchemaOf describes a spec type for editors (JSON Schema draft 2020-12,
// properties only: the API validates the rest and says what is wrong).
func jsonSchemaOf(t reflect.Type) map[string]any {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	switch t.Kind() {
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Int, reflect.Int32, reflect.Int64:
		return map[string]any{"type": "integer"}
	case reflect.Float32, reflect.Float64:
		return map[string]any{"type": "number"}
	case reflect.Slice:
		return map[string]any{"type": "array", "items": jsonSchemaOf(t.Elem())}
	case reflect.Map:
		return map[string]any{"type": "object", "additionalProperties": jsonSchemaOf(t.Elem())}
	case reflect.Struct:
		props := map[string]any{}
		addStructProps(t, props)
		return map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	}
	return map[string]any{}
}

func addStructProps(t reflect.Type, props map[string]any) {
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		if !f.IsExported() {
			continue
		}
		tag := f.Tag.Get("json")
		name, _, _ := strings.Cut(tag, ",")
		if name == "-" {
			continue
		}
		if f.Anonymous && name == "" {
			addStructProps(f.Type, props)
			continue
		}
		if name == "" {
			name = f.Name
		}
		props[name] = jsonSchemaOf(f.Type)
	}
}

// configSchema is the JSON Schema of a whole document of kind k.
func configSchema(k *configKind) map[string]any {
	return map[string]any{
		"$schema":  "https://json-schema.org/draft/2020-12/schema",
		"title":    k.Kind,
		"type":     "object",
		"required": []string{"apiVersion", "kind", "metadata", "spec"},
		"properties": map[string]any{
			"apiVersion": map[string]any{"const": configAPIVersion},
			"kind":       map[string]any{"const": k.Kind},
			"metadata": map[string]any{"type": "object", "required": []string{"name"}, "properties": map[string]any{
				"name":        map[string]any{"type": "string", "pattern": k.namePattern()},
				"labels":      map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "string"}},
				"annotations": map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "string"}},
			}},
			"spec": jsonSchemaOf(reflect.TypeOf(k.newSpec())),
		},
	}
}

// slugify derives a metadata.name from a title.
func slugify(title string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(title) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			dash = false
		case strings.ContainsRune("áàâãä", r):
			b.WriteRune('a')
			dash = false
		case strings.ContainsRune("éèêë", r):
			b.WriteRune('e')
			dash = false
		case strings.ContainsRune("íìîï", r):
			b.WriteRune('i')
			dash = false
		case strings.ContainsRune("óòôõö", r):
			b.WriteRune('o')
			dash = false
		case strings.ContainsRune("úùûü", r):
			b.WriteRune('u')
			dash = false
		case r == 'ç':
			b.WriteRune('c')
			dash = false
		default:
			if !dash && b.Len() > 0 {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	s := strings.Trim(b.String(), "-")
	if len(s) > 56 {
		s = strings.Trim(s[:56], "-")
	}
	if s == "" {
		s = "resource"
	}
	return s
}

// uniqueSlug returns base, or base-2, base-3, ... when taken.
func uniqueSlug(base string, taken map[string]bool) string {
	if !taken[base] {
		return base
	}
	for i := 2; ; i++ {
		s := base + "-" + strconv.Itoa(i)
		if !taken[s] {
			return s
		}
	}
}
