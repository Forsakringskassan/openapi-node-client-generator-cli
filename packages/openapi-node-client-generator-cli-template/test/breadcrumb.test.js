"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");
const apimock = require("@forsakringskassan/apimock-express");

const { DefaultApi, Configuration } = require("../dist/typescript-fetch");

const BREADCRUMB_HEADER = "breadcrumb-id";
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function startMockServer(onRequest) {
    const mock = {
        meta: { title: "ping", method: "GET", url: "/api/ping" },
        defaultResponse: {
            status: 200,
            body: (req) => {
                onRequest(req.headers);
                return { pong: true };
            },
        },
    };
    apimock.config([mock], { verbose: false });

    const server = http.createServer((req, res) => {
        /* apimock-express expects an Express-style request with `originalUrl` set */
        req.originalUrl = req.url;
        apimock.mockRequest(req, res, () => {
            res.statusCode = 404;
            res.end();
        });
    });

    return new Promise((resolve) => {
        server.listen(0, () => resolve(server));
    });
}

test("generated client sends a BREADCRUMB-ID header", async () => {
    let capturedHeaders;
    const server = await startMockServer((headers) => {
        capturedHeaders = headers;
    });

    try {
        const { port } = server.address();
        const api = new DefaultApi(
            new Configuration({ basePath: `http://localhost:${port}` }),
        );

        await api.apiPingGet();

        assert.ok(capturedHeaders, "request never reached the mock server");
        const breadcrumb = capturedHeaders[BREADCRUMB_HEADER];
        assert.ok(breadcrumb, `missing ${BREADCRUMB_HEADER} header`);
        assert.match(breadcrumb, UUID_PATTERN);
    } finally {
        server.close();
    }
});
