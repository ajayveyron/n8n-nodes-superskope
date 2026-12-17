import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

import { workspaceOrigin } from '../nodes/shared/workspace';

export class SuperSkopeApi implements ICredentialType {
	name = 'superSkopeApi';

	displayName = 'SuperSkope API';

	icon: Icon = {
		light: 'file:../nodes/SuperSkope/superskope.svg',
		dark: 'file:../nodes/SuperSkope/superskope.dark.svg',
	};

	documentationUrl = 'https://docs.superskope.com/developers/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'Workspace Address',
			name: 'workspace',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'acme.superskope.com',
			description: 'Your SuperSkope address, like acme.superskope.com',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Create a key in SuperSkope under API and MCP. It is shown once.',
		},
	];

	// Resolves the workspace address with one shared rule and sends the key only to that host.
	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return {
			...requestOptions,
			baseURL: workspaceOrigin(credentials.workspace),
			headers: {
				...requestOptions.headers,
				Authorization: `Bearer ${String(credentials.apiKey ?? '').trim()}`,
			},
		};
	}

	test: ICredentialTestRequest = {
		request: {
			method: 'GET',
			url: '/api/v1/key',
		},
	};
}
