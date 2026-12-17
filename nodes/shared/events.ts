import type { IDataObject, INodePropertyOptions } from 'n8n-workflow';

/** Event types the subscriptions API accepts, with the names people see in n8n. Sorted by name. */
export const EVENT_OPTIONS: INodePropertyOptions[] = [
	{
		name: 'Connection Changed',
		value: 'connection.changed',
		description: 'The WhatsApp number connected, disconnected or needs attention',
	},
	{
		name: 'Group Details Changed',
		value: 'group.updated',
		description: 'A group name, photo or setting changed',
	},
	{
		name: 'Group Members Changed',
		value: 'group.participants',
		description: 'People joined, left or changed role in a group',
	},
	{ name: 'Joined Group', value: 'group.joined', description: 'The number was added to a group' },
	{
		name: 'Left Group',
		value: 'group.left',
		description: 'The number left or was removed from a group',
	},
	{
		name: 'Message Deleted',
		value: 'message.deleted',
		description: 'A message was deleted for everyone',
	},
	{ name: 'Message Edited', value: 'message.edited', description: 'A message was edited' },
	{
		name: 'Message Receipt',
		value: 'message.receipt',
		description: 'A sent message was delivered or read',
	},
	{
		name: 'New Incoming Message',
		value: 'message.received',
		description: 'Someone sent the number a message',
	},
	{
		name: 'New Outgoing Message',
		value: 'message.sent',
		description: 'The number sent a message, from the phone, the team inbox or the API',
	},
	{ name: 'New Reaction', value: 'message.reaction', description: 'Someone reacted to a message' },
	{
		name: 'Send Confirmed',
		value: 'message.submitted',
		description: 'WhatsApp confirmed a message sent through SuperSkope',
	},
	{
		name: 'Send Unconfirmed',
		value: 'message.uncertain',
		description:
			'WhatsApp did not confirm a message sent through SuperSkope. Check the chat before sending it again.',
	},
];

export const EVENT_TYPES = EVENT_OPTIONS.map((option) => String(option.value));

export type Conversations = 'all' | 'direct' | 'group';

export const isGroupChat = (chatId: unknown): boolean =>
	typeof chatId === 'string' && chatId.endsWith('@g.us');

const isDirectChat = (chatId: unknown): boolean =>
	typeof chatId === 'string' && /@(c\.us|lid)$/.test(chatId);

function eventChatId(event: IDataObject): string | null {
	if (typeof event.chatId === 'string' && event.chatId) return event.chatId;
	const chat = event.chat as IDataObject | null | undefined;
	return chat && typeof chat.id === 'string' ? chat.id : null;
}

/**
 * Whether an event passes the Conversations option. Events that are not about one chat
 * (such as Connection Changed) always pass, so they are never silently dropped.
 */
export function matchesConversations(event: IDataObject, conversations: Conversations): boolean {
	if (conversations === 'all') return true;
	const chatId = eventChatId(event);
	if (!chatId) return true;
	return conversations === 'group' ? isGroupChat(chatId) : isDirectChat(chatId);
}

function isoFromSeconds(value: unknown): string | null {
	if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
	const date = new Date(value * 1000);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The raw event plus flat fields that are easy to map in later steps. */
export function flattenEvent(event: IDataObject): IDataObject {
	const data = (event.data && typeof event.data === 'object' ? event.data : {}) as IDataObject;
	const message = (
		data.message && typeof data.message === 'object' ? data.message : null
	) as IDataObject | null;
	const chat = (
		event.chat && typeof event.chat === 'object' ? event.chat : null
	) as IDataObject | null;
	const chatId = eventChatId(event);
	const fromMe =
		typeof message?.fromMe === 'boolean'
			? message.fromMe
			: typeof data.fromMe === 'boolean'
				? data.fromMe
				: event.type === 'message.sent'
					? true
					: event.type === 'message.received'
						? false
						: null;
	return {
		...event,
		message_id: text(data.messageId) ?? text(message?.id),
		chat_id: chatId,
		chat_name: text(chat?.name),
		chat_number: text(chat?.number),
		is_group: chatId ? isGroupChat(chatId) : null,
		from_me: fromMe,
		sender_name: text(message?.senderName),
		sender_number: text(message?.senderNumber),
		text: text(message?.text),
		sent_at:
			isoFromSeconds(message?.timestamp) ?? isoFromSeconds(data.timestamp) ?? text(event.createdAt),
	};
}
