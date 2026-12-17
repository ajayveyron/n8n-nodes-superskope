import type { INodeProperties } from 'n8n-workflow';

export const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Chat', value: 'chat' },
		{ name: 'Message', value: 'message' },
		{ name: 'Ticket', value: 'ticket' },
	],
	default: 'message',
};

export const messageProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['message'] } },
		options: [
			{
				name: 'Send',
				value: 'send',
				description: 'Send a WhatsApp text message',
				action: 'Send a message',
			},
		],
		default: 'send',
	},
	{
		displayName: 'To',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: '+919812345678',
		description:
			'Phone number with country code, or a chat ID such as 919812345678@c.us or 120363000000000000@g.us',
		displayOptions: { show: { resource: ['message'], operation: ['send'] } },
	},
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		required: true,
		default: '',
		typeOptions: { rows: 4 },
		description: 'The message, up to 4,000 characters',
		displayOptions: { show: { resource: ['message'], operation: ['send'] } },
	},
];

const priorityOptions = [
	{ name: 'High', value: 'high' },
	{ name: 'Low', value: 'low' },
	{ name: 'Normal', value: 'normal' },
	{ name: 'Urgent', value: 'urgent' },
];

const statusOptions = [
	{ name: 'Cancelled', value: 'cancelled' },
	{ name: 'In Progress', value: 'in_progress' },
	{ name: 'Open', value: 'open' },
	{ name: 'Resolved', value: 'resolved' },
	{ name: 'Waiting', value: 'waiting' },
];

export const ticketProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['ticket'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Create a ticket in a chat',
				action: 'Create a ticket',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'Get many tickets',
				action: 'Get many tickets',
			},
		],
		default: 'create',
	},
	{
		displayName: 'Title',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		description: 'Ticket title, up to 160 characters',
		displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
	},
	{
		displayName: 'Chat ID',
		name: 'chatId',
		type: 'string',
		required: true,
		default: '',
		placeholder: '919812345678@c.us',
		description: 'The chat the ticket belongs to. The API key needs access to it.',
		displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
		options: [
			{
				displayName: 'Description',
				name: 'description',
				type: 'string',
				default: '',
				typeOptions: { rows: 3 },
				description: 'Up to 4,000 characters',
			},
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'options',
				options: priorityOptions,
				default: 'normal',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: statusOptions,
				default: 'open',
			},
		],
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: ['ticket'], operation: ['getAll'] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 500 },
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['ticket'], operation: ['getAll'], returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['ticket'], operation: ['getAll'] } },
		options: [
			{
				displayName: 'Chat ID',
				name: 'chatId',
				type: 'string',
				default: '',
				placeholder: '919812345678@c.us',
				description: 'Only tickets in this chat',
			},
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'multiOptions',
				options: priorityOptions,
				default: [],
				description: 'Only tickets with any of these priorities',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'multiOptions',
				options: [
					{ name: 'Active (Open, In Progress or Waiting)', value: 'active' },
					...statusOptions,
				],
				default: [],
				description: 'Only tickets in any of these statuses',
			},
		],
	},
];

export const chatProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['chat'] } },
		options: [
			{
				name: 'Find by Phone Number',
				value: 'findByPhone',
				description: 'Check a number on WhatsApp and get its chat ID',
				action: 'Find a chat by phone number',
			},
		],
		default: 'findByPhone',
	},
	{
		displayName: 'Phone Number',
		name: 'phoneNumber',
		type: 'string',
		required: true,
		default: '',
		placeholder: '+919812345678',
		description:
			'Phone number with country code. Returns nothing when the number is not on WhatsApp.',
		displayOptions: { show: { resource: ['chat'], operation: ['findByPhone'] } },
	},
];
