import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	EVENT_OPTIONS,
	EVENT_TYPES,
	flattenEvent,
	matchesConversations,
	type Conversations,
} from '../shared/events';
import { verifyDelivery, type SignatureCheck } from '../shared/signature';
import { apiError, apiRequest, isOk } from '../shared/transport';
import { isDeliverableUrl } from '../shared/workspace';

/** One subscription per webhook address (test and production differ), with the secret that signs its deliveries. */
interface StoredSubscription {
	id: string;
	secret: string;
	events: string[];
}

type Stored = Record<string, StoredSubscription>;

const EVENTS_HINT =
	'In SuperSkope under API and MCP, give the API key "Receive event notifications". To get message text, also give it "Include message text in message events" and "Read messages and attachments".';

function stored(data: IDataObject): Stored {
	const value = data.subscriptions;
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as unknown as Stored)
		: {};
}

function save(data: IDataObject, subscriptions: Stored): void {
	if (Object.keys(subscriptions).length)
		data.subscriptions = subscriptions as unknown as IDataObject;
	else delete data.subscriptions;
}

function selectedEvents(this: IHookFunctions): string[] {
	const events = this.getNodeParameter('events', []) as string[];
	return [...new Set(events.filter((event) => EVENT_TYPES.includes(event)))].sort();
}

const sameEvents = (a: unknown, b: string[]): boolean =>
	Array.isArray(a) && JSON.stringify([...new Set(a.map(String))].sort()) === JSON.stringify(b);

function webhookUrl(this: IHookFunctions): string {
	const url = this.getNodeWebhookUrl('default');
	if (!url)
		throw new NodeOperationError(
			this.getNode(),
			'n8n did not provide a webhook address for this trigger.',
		);
	return url;
}

async function listSubscriptions(this: IHookFunctions): Promise<IDataObject[]> {
	const response = await apiRequest.call(this, { method: 'GET', path: '/subscriptions' });
	if (!isOk(response))
		throw apiError(this.getNode(), response, {
			hint: response.statusCode === 403 ? EVENTS_HINT : undefined,
		});
	return Array.isArray(response.body.subscriptions)
		? (response.body.subscriptions as IDataObject[])
		: [];
}

/** Removes one subscription. Already gone (404) counts as removed. */
async function removeSubscription(this: IHookFunctions, id: string): Promise<void> {
	const response = await apiRequest.call(this, {
		method: 'DELETE',
		path: `/subscriptions/${encodeURIComponent(id)}`,
	});
	if (!isOk(response) && response.statusCode !== 404) throw apiError(this.getNode(), response);
}

export class SuperSkopeTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SuperSkope Trigger',
		name: 'superSkopeTrigger',
		icon: {
			light: 'file:../SuperSkope/superskope.svg',
			dark: 'file:../SuperSkope/superskope.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when a WhatsApp message or other SuperSkope event arrives',
		defaults: { name: 'SuperSkope Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'superSkopeApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: EVENT_OPTIONS,
				default: ['message.received'],
				description: 'The events that start the workflow',
			},
			{
				displayName: 'Conversations',
				name: 'conversations',
				type: 'options',
				required: true,
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Only Direct Chats', value: 'direct' },
					{ name: 'Only Groups', value: 'group' },
				],
				default: 'all',
				description:
					'Which chats start the workflow. Events not about one chat, like Connection Changed, always do.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = webhookUrl.call(this);
				const subscriptions = stored(data);
				const mine = subscriptions[url];
				if (!mine?.id || !mine.secret) return false;
				const found = (await listSubscriptions.call(this)).find((s) => s.id === mine.id);
				if (found && found.url === url && sameEvents(found.events, selectedEvents.call(this)))
					return true;
				if (!found) {
					delete subscriptions[url];
					save(data, subscriptions);
				}
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = webhookUrl.call(this);
				const events = selectedEvents.call(this);
				if (!events.length)
					throw new NodeOperationError(this.getNode(), 'Choose at least one event.');
				if (!isDeliverableUrl(url)) {
					throw new NodeOperationError(
						this.getNode(),
						`SuperSkope only sends events to a public https address on port 443. This trigger's address is ${url}.`,
						{
							description:
								'Set WEBHOOK_URL on your n8n instance to its public https address, for example through a tunnel or reverse proxy, then activate the workflow again.',
						},
					);
				}
				// Clear out what an earlier activation of this same address left behind, so events are not delivered twice.
				for (const old of await listSubscriptions.call(this)) {
					if (old.url === url && typeof old.id === 'string')
						await removeSubscription.call(this, old.id);
				}
				const response = await apiRequest.call(this, {
					method: 'POST',
					path: '/subscriptions',
					body: { url, events },
				});
				if (!isOk(response)) {
					throw apiError(this.getNode(), response, {
						hint: response.statusCode === 403 ? EVENTS_HINT : undefined,
					});
				}
				const { id, secret } = response.body;
				if (typeof id !== 'string' || typeof secret !== 'string' || !id || !secret) {
					throw new NodeOperationError(
						this.getNode(),
						'SuperSkope did not return a subscription ID and signing secret.',
					);
				}
				save(data, { ...stored(data), [url]: { id, secret, events } });
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = webhookUrl.call(this);
				const subscriptions = stored(data);
				const mine = subscriptions[url];
				if (!mine?.id) return true;
				try {
					await removeSubscription.call(this, mine.id);
				} catch (error) {
					this.logger.warn(
						`SuperSkope could not remove event subscription ${mine.id}: ${(error as Error).message}`,
					);
					return false;
				}
				delete subscriptions[url];
				save(data, subscriptions);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const secrets = Object.values(stored(this.getWorkflowStaticData('node')))
			.map((s) => s.secret)
			.filter((secret) => typeof secret === 'string' && secret);
		let check: SignatureCheck = { ok: false, reason: 'missing-secret' };
		for (const secret of secrets) {
			check = verifyDelivery({
				secret,
				timestamp: req.headers['x-superskope-timestamp'],
				signature: req.headers['x-superskope-signature'],
				rawBody: req.rawBody,
			});
			if (check.ok) break;
		}
		if (!check.ok) {
			this.logger.warn(`SuperSkope Trigger refused a delivery: ${check.reason}`);
			this.getResponseObject().status(401).json({ error: 'Signature check failed.' });
			return { noWebhookResponse: true };
		}

		let event: IDataObject;
		try {
			const parsed: unknown = JSON.parse(req.rawBody.toString('utf8'));
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
				throw new NodeOperationError(this.getNode(), 'Not an event.');
			event = parsed as IDataObject;
		} catch {
			this.getResponseObject().status(400).json({ error: 'Send one JSON event.' });
			return { noWebhookResponse: true };
		}

		const events = this.getNodeParameter('events', []) as string[];
		const conversations = this.getNodeParameter('conversations', 'all') as Conversations;
		if (!events.includes(String(event.type)) || !matchesConversations(event, conversations))
			return {};

		return { workflowData: [this.helpers.returnJsonArray([flattenEvent(event)])] };
	}
}
