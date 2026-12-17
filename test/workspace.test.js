'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { dist, CREDENTIALS } = require('./helpers');
const { workspaceOrigin, apiBaseUrl, isDeliverableUrl } = dist('nodes/shared/workspace.js');
const { SuperSkopeApi } = dist('credentials/SuperSkopeApi.credentials.js');

describe('workspace address', () => {
	const good = {
		acme: 'https://acme.superskope.com',
		'Acme ': 'https://acme.superskope.com',
		'acme.superskope.com': 'https://acme.superskope.com',
		'https://acme.superskope.com/anything?x=1': 'https://acme.superskope.com',
		'HTTPS://Acme.SuperSkope.com/': 'https://acme.superskope.com',
		'acme.superskope.com/inbox': 'https://acme.superskope.com',
		'https://acme.superskope.com:443/': 'https://acme.superskope.com',
		'api.superskope.com': 'https://api.superskope.com',
		'chat.example.co.uk': 'https://chat.example.co.uk',
		'https://whatsapp.example.com/api/v1': 'https://whatsapp.example.com',
		// A bare label is always a superskope.com workspace.
		localhost: 'https://localhost.superskope.com',
	};
	for (const [input, expected] of Object.entries(good)) {
		it(`accepts ${JSON.stringify(input)}`, () => assert.equal(workspaceOrigin(input), expected));
	}

	const refused = [
		'',
		'   ',
		undefined,
		'http://acme.superskope.com',
		'ftp://acme.superskope.com',
		'https://acme.superskope.com:8443',
		'acme.superskope.com:3012',
		'https://user:pass@acme.superskope.com',
		'https://token@acme.superskope.com',
		'127.0.0.1',
		'https://10.0.0.5',
		'https://[::1]',
		'0x7f.1',
		'https://localhost',
		'app.localhost',
		'acme_corp.example.com',
		'https://-bad.example.com',
		'not a host',
	];
	for (const input of refused) {
		it(`refuses ${JSON.stringify(input)}`, () => assert.throws(() => workspaceOrigin(input), /workspace address/i));
	}

	it('builds the API base from the same rule', () => {
		assert.equal(apiBaseUrl('acme'), 'https://acme.superskope.com/api/v1');
	});
});

describe('credential', () => {
	it('sends the bearer key to the normalised workspace only', async () => {
		const credential = new SuperSkopeApi();
		const options = await credential.authenticate(
			{ workspace: 'https://acme.superskope.com/inbox', apiKey: ' key-123 ' },
			{ url: '/api/v1/key', headers: { Accept: 'application/json' } },
		);
		assert.equal(options.baseURL, 'https://acme.superskope.com');
		assert.equal(options.headers.Authorization, 'Bearer key-123');
		assert.equal(options.headers.Accept, 'application/json');
		assert.equal(new URL(options.url, options.baseURL).toString(), 'https://acme.superskope.com/api/v1/key');
	});

	it('refuses a workspace that would send the key somewhere unsafe', async () => {
		const credential = new SuperSkopeApi();
		await assert.rejects(credential.authenticate({ ...CREDENTIALS, workspace: 'http://10.0.0.5:8080' }, { url: '/api/v1/key' }), /workspace address/i);
	});

	it('is tested with GET /api/v1/key', () => {
		const credential = new SuperSkopeApi();
		assert.deepEqual(credential.test.request, { method: 'GET', url: '/api/v1/key' });
		assert.deepEqual(
			credential.properties.map((p) => [p.name, p.typeOptions?.password === true]),
			[
				['workspace', false],
				['apiKey', true],
			],
		);
	});
});

describe('event delivery address', () => {
	it('accepts a public https n8n webhook address', () => {
		assert.equal(isDeliverableUrl('https://n8n.example.com/webhook/0f6c/webhook'), true);
		assert.equal(isDeliverableUrl('https://n8n.example.com:443/webhook-test/0f6c/webhook'), true);
	});
	for (const url of [
		'http://n8n.example.com/webhook/1',
		'https://localhost:5678/webhook/1',
		'https://n8n.example.com:5678/webhook/1',
		'https://192.168.1.4/webhook/1',
		'https://n8n.example.com/webhook/1?x=1',
		'https://u:p@n8n.example.com/webhook/1',
		'https://n8n/webhook/1',
	]) {
		it(`refuses ${url}`, () => assert.equal(isDeliverableUrl(url), false));
	}
});
