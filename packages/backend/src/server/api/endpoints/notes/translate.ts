/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { URLSearchParams } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { GetterService } from '@/server/api/GetterService.js';
import { RoleService } from '@/core/RoleService.js';
import { MiMeta } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	kind: 'read:account',

	// 運営者の翻訳API利用枠を一般ユーザーの連打から守るため回数を制限する
	limit: {
		duration: ms('1hour'),
		max: 120,
	},

	res: {
		type: 'object',
		optional: true, nullable: false,
		properties: {
			sourceLang: { type: 'string' },
			text: { type: 'string' },
		},
	},

	errors: {
		unavailable: {
			message: 'Translate of notes unavailable.',
			code: 'UNAVAILABLE',
			id: '50a70314-2d8a-431b-b433-efa5cc56444c',
		},
		noSuchNote: {
			message: 'No such note.',
			code: 'NO_SUCH_NOTE',
			id: 'bea9b03f-36e0-49c5-a4db-627a029f8971',
		},
		cannotTranslateInvisibleNote: {
			message: 'Cannot translate invisible note.',
			code: 'CANNOT_TRANSLATE_INVISIBLE_NOTE',
			id: 'ea29f2ca-c368-43b3-aaf1-5ac3e74bbe5d',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		noteId: { type: 'string', format: 'misskey:id' },
		targetLang: { type: 'string' },
	},
	required: ['noteId', 'targetLang'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private noteEntityService: NoteEntityService,
		private getterService: GetterService,
		private httpRequestService: HttpRequestService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const policies = await this.roleService.getUserPolicies(me.id);
			if (!policies.canUseTranslator) {
				throw new ApiError(meta.errors.unavailable);
			}

			const note = await this.getterService.getNote(ps.noteId).catch(err => {
				if (err.id === '9725d0ce-ba28-4dde-95a7-2cbb2c15de24') throw new ApiError(meta.errors.noSuchNote);
				throw err;
			});

			if (!(await this.noteEntityService.isVisibleForMe(note, me.id))) {
				throw new ApiError(meta.errors.cannotTranslateInvisibleNote);
			}

			// makeNotesHiddenBefore などで中身が隠されるノート
			const packedNote = await this.noteEntityService.pack(note, me);
			if (packedNote.isHidden) {
				throw new ApiError(meta.errors.cannotTranslateInvisibleNote);
			}

			let text = note.text ?? '';
			if (note.cw != null) {
				text = `${note.cw}\n-----\n${text}`;
			}

			if (text.trim() === '') {
				return;
			}

			if (this.serverSettings.deeplAuthKey == null && !this.serverSettings.deeplFreeMode) {
				throw new ApiError(meta.errors.unavailable);
			}

			if (this.serverSettings.deeplFreeMode && !this.serverSettings.deeplFreeInstance) {
				throw new ApiError(meta.errors.unavailable);
			}

			let targetLang = ps.targetLang;
			if (/^zh-(hant|tw|hk|mo)\b/i.test(targetLang)) {
				// DeepL translates plain "ZH" into Simplified Chinese, so Traditional Chinese needs the explicit "ZH-HANT" code
				targetLang = 'ZH-HANT';
			} else if (targetLang.includes('-')) {
				targetLang = targetLang.split('-')[0];
			}

			const params = new URLSearchParams();
			params.append('text', text);
			params.append('target_lang', targetLang);

			const useFreeInstance = this.serverSettings.deeplFreeMode && this.serverSettings.deeplFreeInstance != null;
			const headers: Record<string, string> = {
				'Content-Type': 'application/x-www-form-urlencoded',
				Accept: 'application/json, */*',
			};
			// DeepLX インスタンスに公式 DeepL の API キーを送出しない
			if (!useFreeInstance && this.serverSettings.deeplAuthKey != null) {
				headers['Authorization'] = `DeepL-Auth-Key ${this.serverSettings.deeplAuthKey}`;
			}

			const freeInstance = this.serverSettings.deeplFreeInstance;
			const endpoint = useFreeInstance && freeInstance != null
				? freeInstance
				: this.serverSettings.deeplIsPro ? 'https://api.deepl.com/v2/translate' : 'https://api-free.deepl.com/v2/translate';

			const res = await this.httpRequestService.send(endpoint, {
				method: 'POST',
				headers,
				body: params.toString(),
			});

			if (this.serverSettings.deeplAuthKey) {
				const json = (await res.json()) as {
					translations: {
						detected_source_language: string;
						text: string;
					}[];
				};

				return {
					sourceLang: json.translations[0].detected_source_language,
					text: json.translations[0].text,
				};
			} else {
				const json = (await res.json()) as {
					code: number,
					message: string,
					data: string,
					source_lang: string,
					target_lang: string,
					alternatives: string[],
				};

				const languageNames = new Intl.DisplayNames(['en'], {
					type: 'language',
				});

				return {
					sourceLang: languageNames.of(json.source_lang),
					text: json.data,
				};
			}
		});
	}
}
