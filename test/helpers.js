'use strict';
// Offline test harness: fake n8n contexts and a fake SuperSkope API. No network.
const path = require('node:path');

const dist = (file) => require(path.join(__dirname, '..', 'dist', file));

const { SuperSkopeApi } = dist('credentials/SuperSkopeApi.credentials.js');
const { SuperSkope } = dist('nodes/SuperSkope/SuperSkope.node.js');
const { SuperSkopeTrigger } = dist('nodes/SuperSkopeTrigger/SuperSkopeTrigger.node.js');

const CREDENTIALS = { workspace: 'acme', apiKey: 'test-key-not-real' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const node = (name, type) => ({
	id: 'node-1',
	name,
	type,
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
});

/**
 * A fake API. `routes` maps "METHOD /path" (path without the query) to a reply object
 * `{status, body, headers}`, a function returning one, or an array of replies used in order.
 * A reply of `{networkError: true}` throws like a request that got no answer.
 */
function fakeApi(routes, credentials = CREDENTIALS) {
	const calls = [];
	const credential = new SuperSkopeApi();
	async function httpRequestWithAuthentication(name, options) {
		if (name !== 'superSkopeApi') throw new Error(`Unexpected credential ${name}`);
		const authed = await credential.authenticate(credentials, options);
		const url = new URL(authed.url, authed.baseURL);
		const call = {
			method: authed.method || 'GET',
			url: url.toString(),
			path: decodeURIComponent(url.pathname).replace(/^\/api\/v1/, ''),
			query: url.searchParams,
			headers: authed.headers || {},
			body: authed.body,
			options: authed,
		};
		calls.push(call);
		const key = `${call.method} ${call.path}`;
		let reply = routes[key];
		if (Array.isArray(reply)) reply = reply.shift();
		if (typeof reply === 'function') reply = reply(call);
		if (!reply) throw new Error(`No fake route for ${key}`);
		if (reply.networkError) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
		const status = reply.status ?? 200;
		if (!(options.ignoreHttpStatusErrors && options.returnFullResponse)) {
			throw new Error('Requests must read full responses and ignore HTTP status errors');
		}
		return { statusCode: status, headers: reply.headers ?? {}, body: reply.body ?? {} };
	}
	return { calls, httpRequestWithAuthentication };
}

/** Runs the SuperSkope node once with the given parameters per item. */
async function runNode(params, routes, { items, continueOnFail = false } = {}) {
	const api = fakeApi(routes);
	const list = items ?? [params];
	const context = {
		getInputData: () => list.map(() => ({ json: {} })),
		getNodeParameter(name, i, fallback) {
			const value = list[i][name];
			return value === undefined ? fallback : value;
		},
		getNode: () => node('SuperSkope', 'n8n-nodes-superskope.superSkope'),
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: api.httpRequestWithAuthentication },
		logger: { warn() {}, debug() {}, info() {}, error() {} },
	};
	const instance = new SuperSkope();
	try {
		const output = await instance.execute.call(context);
		return { output: output[0].map((item) => item.json), paired: output[0], calls: api.calls };
	} catch (error) {
		return { error, calls: api.calls };
	}
}

/** Builds a trigger context sharing one static data object across hook and webhook calls. */
function triggerContext({ routes = {}, url = 'https://n8n.example.com/webhook/abc/webhook', params = {}, staticData = {} } = {}) {
	const api = fakeApi(routes);
	const warnings = [];
	const values = { events: ['message.received'], conversations: 'all', ...params };
	const base = {
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (name, fallback) => (values[name] === undefined ? fallback : values[name]),
		getNode: () => node('SuperSkope Trigger', 'n8n-nodes-superskope.superSkopeTrigger'),
		logger: { warn: (m) => warnings.push(m), debug() {}, info() {}, error() {} },
	};
	const hook = {
		...base,
		getNodeWebhookUrl: () => url,
		helpers: { httpRequestWithAuthentication: api.httpRequestWithAuthentication },
	};
	const trigger = new SuperSkopeTrigger();
	const methods = trigger.webhookMethods.default;
	return {
		staticData,
		calls: api.calls,
		warnings,
		checkExists: () => methods.checkExists.call(hook),
		create: () => methods.create.call(hook),
		remove: () => methods.delete.call(hook),
		async deliver({ rawBody, headers }) {
			const response = { statusCode: 200, payload: undefined };
			const res = {
				status(code) {
					response.statusCode = code;
					return res;
				},
				json(payload) {
					response.payload = payload;
					return res;
				},
				send(payload) {
					response.payload = payload;
					return res;
				},
				end() {
					return res;
				},
			};
			const webhookContext = {
				...base,
				getRequestObject: () => ({ headers, rawBody, body: JSON.parse(rawBody.toString('utf8')) }),
				getResponseObject: () => res,
				helpers: { returnJsonArray: (list) => list.map((json) => ({ json })) },
			};
			const result = await trigger.webhook.call(webhookContext);
			return { result, response };
		},
	};
}

module.exports = { dist, CREDENTIALS, UUID, fakeApi, runNode, triggerContext };
