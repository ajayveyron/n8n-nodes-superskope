import type {
	IDataObject,
	IExecuteFunctions,
	INode,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { createTicket, findChatByPhone, getManyTickets, sendMessage } from './actions';
import {
	chatProperties,
	messageProperties,
	resourceProperty,
	ticketProperties,
} from './descriptions';

/** Keeps an error this node already explained, and wraps anything else with the item it came from. */
function toNodeError(
	node: INode,
	error: unknown,
	itemIndex: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(node, error as Error, { itemIndex });
}

export class SuperSkope implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SuperSkope',
		name: 'superSkope',
		icon: { light: 'file:superskope.svg', dark: 'file:superskope.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send WhatsApp messages, find chats and work with tickets in SuperSkope',
		defaults: { name: 'SuperSkope' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'superSkopeApi', required: true }],
		properties: [resourceProperty, ...messageProperties, ...ticketProperties, ...chatProperties],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let results: IDataObject[];
				if (resource === 'message' && operation === 'send') {
					results = [await sendMessage.call(this, i)];
				} else if (resource === 'ticket' && operation === 'create') {
					results = [await createTicket.call(this, i)];
				} else if (resource === 'ticket' && operation === 'getAll') {
					results = await getManyTickets.call(this, i);
				} else if (resource === 'chat' && operation === 'findByPhone') {
					results = await findChatByPhone.call(this, i);
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported.`,
						{
							itemIndex: i,
						},
					);
				}
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw toNodeError(this.getNode(), error, i);
			}
		}

		return [returnData];
	}
}
