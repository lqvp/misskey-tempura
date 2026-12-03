/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { HttpRequestService } from '@/core/HttpRequestService.js';
import { OpenAiCompatibleLlmService } from '@/core/OpenAiCompatibleLlmService.js';

const SERVER_SETTINGS = {
	serverOpenAIBaseURL: ' https://server-llm.example.com/v1/ ',
	serverOpenAIApiKey: 'server-key',
};

function makeService(): OpenAiCompatibleLlmService {
	return new OpenAiCompatibleLlmService({} as HttpRequestService);
}

describe('OpenAiCompatibleLlmService.resolveConnection', () => {
	test('uses server settings in server-provided mode', () => {
		const resolution = makeService().resolveConnection(SERVER_SETTINGS, {});

		expect(resolution).toEqual({
			ok: true,
			connection: {
				userSpecified: false,
				apiKey: 'server-key',
				baseURL: 'https://server-llm.example.com/v1',
			},
		});
	});

	test('does not send the server API key to a user-specified baseUrl', () => {
		const resolution = makeService().resolveConnection(SERVER_SETTINGS, {
			baseUrl: 'https://user-llm.example.com/v1',
		});

		expect(resolution).toEqual({
			ok: false,
			errorMessage: 'apiKey is required when baseUrl is specified',
		});
	});

	test('uses the user key and baseUrl when both are specified', () => {
		const resolution = makeService().resolveConnection(SERVER_SETTINGS, {
			baseUrl: 'https://user-llm.example.com/v1/',
			apiKey: 'user-key',
		});

		expect(resolution).toEqual({
			ok: true,
			connection: {
				userSpecified: true,
				apiKey: 'user-key',
				baseURL: 'https://user-llm.example.com/v1',
			},
		});
	});

	test('uses the user key with the server baseUrl when only apiKey is specified', () => {
		const resolution = makeService().resolveConnection(SERVER_SETTINGS, {
			apiKey: 'user-key',
		});

		expect(resolution).toEqual({
			ok: true,
			connection: {
				userSpecified: true,
				apiKey: 'user-key',
				baseURL: 'https://server-llm.example.com/v1',
			},
		});
	});
});
