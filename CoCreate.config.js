module.exports = {
    "organizationId": "",
    "key": "",
    "host": "",
    "sources": [
        {
            "array": "files",
            "object": {
                "name": "index.html",
                "path": "/docs/telemetry",
                "pathname": "/docs/telemetry/index.html",
                "src": "{{./docs/index.html}}",
                "host": [
                    "*"
                ],
                "directory": "telemetry",
                "content-type": "text/html",
                "public": "true"
            }
        }
    ]
};