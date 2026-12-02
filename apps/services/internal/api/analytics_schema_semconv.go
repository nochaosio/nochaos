package api

// OpenTelemetry semantic convention names for the schema view's hints.
// semconvRenames is a copy of Semconv.RENAMES in the Flink jobs
// (apps/flink-jobs/.../common/Semconv.java): deprecated name -> stable name.
// TestSemconvRenamesMatchFlink fails when the two drift apart.
var semconvRenames = map[string]string{
	"deployment.environment":       "deployment.environment.name",
	"http.method":                  "http.request.method",
	"http.status_code":             "http.response.status_code",
	"http.url":                     "url.full",
	"http.target":                  "url.path",
	"http.scheme":                  "url.scheme",
	"http.user_agent":              "user_agent.original",
	"http.client_ip":               "client.address",
	"http.request_content_length":  "http.request.body.size",
	"http.response_content_length": "http.response.body.size",
	"net.peer.name":                "server.address",
	"net.peer.port":                "server.port",
	"net.host.name":                "server.address",
	"net.host.port":                "server.port",
	"net.sock.peer.addr":           "network.peer.address",
	"net.sock.peer.port":           "network.peer.port",
	"net.transport":                "network.transport",
	"db.system":                    "db.system.name",
	"db.name":                      "db.namespace",
	"db.operation":                 "db.operation.name",
	"db.statement":                 "db.query.text",
	"db.sql.table":                 "db.collection.name",
	"messaging.destination":        "messaging.destination.name",
	"messaging.operation":          "messaging.operation.type",
	"code.function":                "code.function.name",
	"code.filepath":                "code.file.path",
	"code.lineno":                  "code.line.number",
	"exception.escaped":            "exception.escaped",
	"enduser.id":                   "user.id",
}

// semconvStable lists stable names the platform relies on, besides the
// targets of semconvRenames.
var semconvStable = map[string]bool{
	"service.name": true, "service.namespace": true, "service.version": true, "service.instance.id": true,
	"telemetry.sdk.name": true, "telemetry.sdk.language": true, "telemetry.sdk.version": true,
	"host.name": true, "host.arch": true, "os.type": true, "process.pid": true, "process.runtime.name": true,
	"container.id": true, "k8s.pod.name": true, "k8s.namespace.name": true, "k8s.node.name": true, "k8s.deployment.name": true,
	"cloud.provider": true, "cloud.region": true,
	"http.route": true, "url.query": true, "network.protocol.version": true, "error.type": true,
	"rpc.system": true, "rpc.service": true, "rpc.method": true, "peer.service": true,
	"messaging.system": true, "exception.type": true, "exception.message": true, "exception.stacktrace": true,
}

// semconvOf tells whether an attribute name is a stable semantic convention
// name, a deprecated one (with its replacement), or neither ("").
func semconvOf(name string) semconvHint {
	if stable, ok := semconvRenames[name]; ok {
		if stable == name {
			return semconvHint{Status: "deprecated"} // deprecated without a replacement
		}
		return semconvHint{Status: "deprecated", Replacement: stable}
	}
	if semconvStable[name] {
		return semconvHint{Status: "stable"}
	}
	for _, stable := range semconvRenames {
		if stable == name {
			return semconvHint{Status: "stable"}
		}
	}
	return semconvHint{}
}
