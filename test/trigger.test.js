'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { dist, triggerContext } = require('./helpers');
const { verifyDelivery, signDelivery, MAX_SIGNATURE_AGE_SECONDS } = dist('nodes/shared/signature.js');
const { matchesConversations, EVENT_TYPES } = dist('nodes/shared/events.js');

const URL_PROD = 'https://n8n.example.com/webhook/abc/webhook';
const URL_TEST = 'https://n8n.example.com/webhook-test/abc/webhook';
const SUB_ID = '0b9d5c1e-1f2a-4c3b-8d4e-5f6a7b8c9d0e';
const SECRET = 'subscription-secret-for-tests';

const now = () => Math.floor(Date.now() / 1000);

function event(overrides = {}) {
	return {
		id: '7d2f5c3a-0000-4000-8000-000000000001',
		type: 'message.received',
		createdAt: '2026-12-17T10:00:05.000Z',
		accountId: '919800000000@c.us',
		chatId: '919811111111@c.us',
		data: {
			messageId: 'false_919811111111@c.us_ABC',
			fromMe: false,
			ack: 1,
			timestamp: 1797501600,
			message: {
				id: 'false_919811111111@c.us_ABC',
				text: 'Is my order out for delivery?',
				kind: 'text',
				fromMe: false,
				timestamp: 1797501600,
				sender: '919811111111@c.us',
				senderName: 'Riya Sharma',
				senderNumber: '+919811111111',
				hasMedia: false,
			},
		},
		chat: { id: '919811111111@c.us', name: 'Riya Sharma', kind: 'direct', number: '+919811111111' },
		...overrides,
	};
}

function signed(payload, { secret = SECRET, timestamp = String(now()) } = {}) {
	const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
	return {
		rawBody,
		headers: {
			'content-type': 'application/json',
			'x-superskope-timestamp': timestamp,
			'x-superskope-signature': signDelivery(secret, timestamp, rawBody),
		},
	};
}

const subscribed = (url = URL_PROD, extra = {}) => ({
	subscriptions: { [url]: { id: SUB_ID, secret: SECRET, events: ['message.received'] }, ...extra },
});

describe('signature verification', () => {
	const body = Buffer.from('{"id":"1","type":"message.received"}');
	const ts = '1797501600';
	const good = signDelivery(SECRET, ts, body);

	it('accepts a good signature', () => {
		assert.deepEqual(verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: body, nowSeconds: 1797501600 }), { ok: true });
	});

	it('matches the server formula: hex HMAC-SHA256 of timestamp + "." + raw body', () => {
		const { createHmac } = require('node:crypto');
		assert.equal(good, createHmac('sha256', SECRET).update(`${ts}.${body.toString()}`).digest('hex'));
	});

	it('refuses a bad signature, another secret or a changed body', () => {
		const at = 1797501600;
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: ts, signature: 'a'.repeat(64), rawBody: body, nowSeconds: at }).reason, 'mismatch');
		assert.equal(verifyDelivery({ secret: 'other', timestamp: ts, signature: good, rawBody: body, nowSeconds: at }).reason, 'mismatch');
		const reserialised = Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 1));
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: reserialised, nowSeconds: at }).reason, 'mismatch');
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: '1797501601', signature: good, rawBody: body, nowSeconds: at }).reason, 'mismatch');
	});

	it('refuses a stale or future timestamp beyond five minutes', () => {
		const old = verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: body, nowSeconds: 1797501600 + MAX_SIGNATURE_AGE_SECONDS + 1 });
		const ahead = verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: body, nowSeconds: 1797501600 - MAX_SIGNATURE_AGE_SECONDS - 1 });
		assert.equal(old.reason, 'stale');
		assert.equal(ahead.reason, 'stale');
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: body, nowSeconds: 1797501600 + MAX_SIGNATURE_AGE_SECONDS }).ok, true);
	});

	it('refuses missing headers, body or secret', () => {
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: undefined, signature: good, rawBody: body }).reason, 'missing-headers');
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: ts, signature: 'zz', rawBody: body }).reason, 'missing-headers');
		assert.equal(verifyDelivery({ secret: SECRET, timestamp: ts, signature: good, rawBody: undefined }).reason, 'missing-body');
		assert.equal(verifyDelivery({ secret: undefined, timestamp: ts, signature: good, rawBody: body }).reason, 'missing-secret');
	});
});

describe('subscribe and unsubscribe', () => {
	it('subscribes with the webhook address and sorted events, keeping id and secret per address', async () => {
		const t = triggerContext({
			params: { events: ['message.sent', 'message.received', 'message.sent'] },
			routes: {
				'GET /subscriptions': { body: { subscriptions: [] } },
				'POST /subscriptions': (call) => ({ status: 201, body: { id: SUB_ID, url: call.body.url, events: call.body.events, createdAt: 1, secret: SECRET } }),
			},
		});
		assert.equal(await t.create(), true);
		const post = t.calls.find((c) => c.method === 'POST');
		assert.equal(post.url, 'https://acme.superskope.com/api/v1/subscriptions');
		assert.deepEqual(post.body, { url: URL_PROD, events: ['message.received', 'message.sent'] });
		assert.equal(post.headers.Authorization, 'Bearer test-key-not-real');
		assert.deepEqual(t.staticData, { subscriptions: { [URL_PROD]: { id: SUB_ID, secret: SECRET, events: ['message.received', 'message.sent'] } } });
	});

	it('removes an earlier subscription for the same address before subscribing again, and leaves others alone', async () => {
		const t = triggerContext({
			routes: {
				'GET /subscriptions': { body: { subscriptions: [{ id: 'old-1', url: URL_PROD, events: ['message.sent'] }, { id: 'other', url: 'https://elsewhere.example.com/hook', events: ['message.sent'] }] } },
				'DELETE /subscriptions/old-1': { body: { ok: true } },
				'POST /subscriptions': { status: 201, body: { id: SUB_ID, secret: SECRET } },
			},
		});
		await t.create();
		assert.deepEqual(t.calls.map((c) => `${c.method} ${c.path}`), ['GET /subscriptions', 'DELETE /subscriptions/old-1', 'POST /subscriptions']);
	});

	it('refuses an n8n address SuperSkope cannot deliver to, without calling the API', async () => {
		const t = triggerContext({ url: 'http://localhost:5678/webhook/abc/webhook' });
		await assert.rejects(t.create(), /public https address/);
		assert.equal(t.calls.length, 0);
	});

	it('explains a missing events permission', async () => {
		const t = triggerContext({
			routes: {
				'GET /subscriptions': { status: 403, body: { error: 'This API key does not allow this operation or conversation.' } },
			},
		});
		await assert.rejects(t.create(), (error) => {
			assert.match(error.message, /does not allow this operation/);
			assert.match(error.description, /Receive event notifications/);
			return true;
		});
	});

	it('checkExists is true only for the stored subscription with the same address and events', async () => {
		const live = { body: { subscriptions: [{ id: SUB_ID, url: URL_PROD, events: ['message.received'] }] } };
		assert.equal(await triggerContext({ staticData: subscribed(), routes: { 'GET /subscriptions': live } }).checkExists(), true);
		assert.equal(await triggerContext({ staticData: subscribed(), params: { events: ['message.sent'] }, routes: { 'GET /subscriptions': live } }).checkExists(), false);
		assert.equal(await triggerContext({ staticData: {} }).checkExists(), false);
	});

	it('checkExists forgets a subscription SuperSkope no longer has', async () => {
		const t = triggerContext({ staticData: subscribed(), routes: { 'GET /subscriptions': { body: { subscriptions: [] } } } });
		assert.equal(await t.checkExists(), false);
		assert.deepEqual(t.staticData, {});
	});

	it('unsubscribes with DELETE and clears the stored secret', async () => {
		const t = triggerContext({ staticData: subscribed(), routes: { [`DELETE /subscriptions/${SUB_ID}`]: { body: { ok: true } } } });
		assert.equal(await t.remove(), true);
		assert.equal(t.calls[0].method, 'DELETE');
		assert.equal(t.calls[0].body, undefined);
		assert.deepEqual(t.staticData, {});
	});

	it('treats 404 on delete as already removed', async () => {
		const t = triggerContext({ staticData: subscribed(), routes: { [`DELETE /subscriptions/${SUB_ID}`]: { status: 404, body: { error: 'Subscription not found.' } } } });
		assert.equal(await t.remove(), true);
		assert.deepEqual(t.staticData, {});
	});

	it('keeps the subscription and reports failure when delete fails, with a logged reason', async () => {
		const t = triggerContext({ staticData: subscribed(), routes: { [`DELETE /subscriptions/${SUB_ID}`]: { status: 500, body: { error: 'Installation is temporarily unavailable.' } } } });
		assert.equal(await t.remove(), false);
		assert.equal(t.staticData.subscriptions[URL_PROD].id, SUB_ID);
		assert.match(t.warnings[0], /temporarily unavailable/);
	});

	it('only touches the subscription for its own address (test and production stay separate)', async () => {
		const staticData = subscribed(URL_PROD, { [URL_TEST]: { id: 'test-sub', secret: 'test-secret', events: ['message.received'] } });
		const t = triggerContext({ url: URL_TEST, staticData, routes: { 'DELETE /subscriptions/test-sub': { body: { ok: true } } } });
		assert.equal(await t.remove(), true);
		assert.deepEqual(Object.keys(t.staticData.subscriptions), [URL_PROD]);
	});
});

describe('deliveries', () => {
	it('runs the workflow for a signed event with flat fields', async () => {
		const t = triggerContext({ staticData: subscribed() });
		const { result } = await t.deliver(signed(event()));
		const item = result.workflowData[0][0].json;
		assert.equal(item.type, 'message.received');
		assert.equal(item.message_id, 'false_919811111111@c.us_ABC');
		assert.equal(item.chat_id, '919811111111@c.us');
		assert.equal(item.chat_name, 'Riya Sharma');
		assert.equal(item.chat_number, '+919811111111');
		assert.equal(item.is_group, false);
		assert.equal(item.from_me, false);
		assert.equal(item.sender_name, 'Riya Sharma');
		assert.equal(item.sender_number, '+919811111111');
		assert.equal(item.text, 'Is my order out for delivery?');
		assert.equal(item.sent_at, new Date(1797501600 * 1000).toISOString());
		assert.deepEqual(item.data.message.text, 'Is my order out for delivery?');
	});

	it('handles events without message content', async () => {
		const t = triggerContext({ staticData: subscribed(), params: { events: ['message.sent'] } });
		const payload = event({ type: 'message.sent', data: { messageId: 'true_919811111111@c.us_X', fromMe: true, timestamp: 1797501700, message: null, contentUnavailable: true } });
		const item = (await t.deliver(signed(payload))).result.workflowData[0][0].json;
		assert.equal(item.from_me, true);
		assert.equal(item.text, null);
		assert.equal(item.message_id, 'true_919811111111@c.us_X');
		assert.equal(item.sent_at, new Date(1797501700 * 1000).toISOString());
	});

	it('answers 401 and starts nothing for a bad signature', async () => {
		const t = triggerContext({ staticData: subscribed() });
		const delivery = signed(event(), { secret: 'wrong-secret' });
		const { result, response } = await t.deliver(delivery);
		assert.deepEqual(result, { noWebhookResponse: true });
		assert.equal(response.statusCode, 401);
	});

	it('answers 401 for a stale timestamp', async () => {
		const t = triggerContext({ staticData: subscribed() });
		const { result, response } = await t.deliver(signed(event(), { timestamp: String(now() - 600) }));
		assert.deepEqual(result, { noWebhookResponse: true });
		assert.equal(response.statusCode, 401);
	});

	it('answers 401 when nothing is subscribed', async () => {
		const t = triggerContext({ staticData: {} });
		const { response } = await t.deliver(signed(event()));
		assert.equal(response.statusCode, 401);
	});

	it('accepts deliveries for either the test or the production subscription', async () => {
		const staticData = subscribed(URL_PROD, { [URL_TEST]: { id: 'test-sub', secret: 'test-secret', events: ['message.received'] } });
		const t = triggerContext({ staticData });
		assert.ok((await t.deliver(signed(event(), { secret: 'test-secret' }))).result.workflowData);
		assert.ok((await t.deliver(signed(event()))).result.workflowData);
	});

	it('skips event types that are not selected', async () => {
		const t = triggerContext({ staticData: subscribed(), params: { events: ['message.sent'] } });
		const { result, response } = await t.deliver(signed(event()));
		assert.deepEqual(result, {});
		assert.equal(response.statusCode, 200);
	});

	it('filters by conversation kind', async () => {
		const group = event({ chatId: '120363000000000001@g.us', chat: { id: '120363000000000001@g.us', name: 'Dispatch', kind: 'group', number: null } });
		const direct = event();
		const onlyGroups = triggerContext({ staticData: subscribed(), params: { conversations: 'group' } });
		assert.deepEqual((await onlyGroups.deliver(signed(direct))).result, {});
		assert.equal((await onlyGroups.deliver(signed(group))).result.workflowData[0][0].json.is_group, true);
		const onlyDirect = triggerContext({ staticData: subscribed(), params: { conversations: 'direct' } });
		assert.deepEqual((await onlyDirect.deliver(signed(group))).result, {});
		assert.ok((await onlyDirect.deliver(signed(direct))).result.workflowData);
	});
});

describe('conversations filter', () => {
	const direct = { chatId: '919811111111@c.us' };
	const lid = { chatId: '123456789012345@lid' };
	const group = { chatId: '120363000000000001@g.us' };
	const none = { type: 'connection.changed', chatId: null, data: { status: 'WORKING' } };

	it('All lets everything through', () => {
		for (const e of [direct, lid, group, none]) assert.equal(matchesConversations(e, 'all'), true);
	});
	it('Only direct chats', () => {
		assert.deepEqual([direct, lid, group, none].map((e) => matchesConversations(e, 'direct')), [true, true, false, true]);
	});
	it('Only groups', () => {
		assert.deepEqual([direct, lid, group, none].map((e) => matchesConversations(e, 'group')), [false, false, true, true]);
	});
	it('offers every event type the subscriptions API accepts', () => {
		assert.deepEqual([...EVENT_TYPES].sort(), [
			'connection.changed', 'group.joined', 'group.left', 'group.participants', 'group.updated',
			'message.deleted', 'message.edited', 'message.reaction', 'message.receipt', 'message.received',
			'message.sent', 'message.submitted', 'message.uncertain',
		]);
	});
});
