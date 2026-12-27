/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { describe, beforeAll, beforeEach, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';

import { MockResolver } from '../misc/mock-resolver.js';
import type { IActor, IApDocument, IApEmoji, ICollection, IObject, IPost } from '@/core/activitypub/type.js';
import type { MiRemoteUser } from '@/models/User.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import { ApImageService } from '@/core/activitypub/models/ApImageService.js';
import { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { JsonLdService } from '@/core/activitypub/JsonLdService.js';
import { CONTEXT } from '@/core/activitypub/misc/contexts.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { CacheService } from '@/core/CacheService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { EmojisRepository, MiMeta, MiNote, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { DownloadService } from '@/core/DownloadService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { genAidx } from '@/misc/id/aidx.js';

const _filename = fileURLToPath(import.meta.url);
const _dirname = dirname(_filename);

const host = 'https://host1.test';

type NonTransientIActor = IActor & { id: string };
type NonTransientIPost = IPost & { id: string };

function createRandomActor({ actorHost = host } = {}): NonTransientIActor {
	const preferredUsername = secureRndstr(8);
	const actorId = `${actorHost}/users/${preferredUsername.toLowerCase()}`;

	return {
		'@context': 'https://www.w3.org/ns/activitystreams',
		id: actorId,
		type: 'Person',
		preferredUsername,
		inbox: `${actorId}/inbox`,
		outbox: `${actorId}/outbox`,
	};
}

function createRandomNote(actor: NonTransientIActor): NonTransientIPost {
	const id = secureRndstr(8);
	const noteId = `${new URL(actor.id).origin}/notes/${id}`;

	return {
		id: noteId,
		type: 'Note',
		attributedTo: actor.id,
		content: 'test test foo',
	};
}

function createRandomNotes(actor: NonTransientIActor, length: number): NonTransientIPost[] {
	return new Array(length).fill(null).map(() => createRandomNote(actor));
}

function createRandomFeaturedCollection(actor: NonTransientIActor, length: number): ICollection {
	const items = createRandomNotes(actor, length);

	return {
		'@context': 'https://www.w3.org/ns/activitystreams',
		type: 'Collection',
		id: actor.outbox as string,
		totalItems: items.length,
		items,
	};
}

async function createRandomRemoteUser(
	resolver: MockResolver,
	personService: ApPersonService,
): Promise<MiRemoteUser> {
	const actor = createRandomActor();
	resolver.register(actor.id, actor);

	return await personService.createPerson(actor.id, resolver);
}

describe('ActivityPub', () => {
	let userProfilesRepository: UserProfilesRepository;
	let usersRepository: UsersRepository;
	let imageService: ApImageService;
	let noteService: ApNoteService;
	let personService: ApPersonService;
	let rendererService: ApRendererService;
	let jsonLdService: JsonLdService;
	let resolver: MockResolver;
	let federatedInstanceService: FederatedInstanceService;
	let cacheService: CacheService;
	let httpRequestService: HttpRequestService;
	let avatarDecorationService: AvatarDecorationService;
	let customEmojiService: CustomEmojiService;
	let emojisRepository: EmojisRepository;

	const metaInitial = {
		cacheRemoteFiles: true,
		cacheRemoteSensitiveFiles: true,
		enableFanoutTimeline: true,
		enableFanoutTimelineDbFallback: true,
		perUserHomeTimelineCacheMax: 100,
		perLocalUserUserTimelineCacheMax: 100,
		perRemoteUserUserTimelineCacheMax: 100,
		blockedHosts: [] as string[],
		sensitiveWords: [] as string[],
		prohibitedWords: [] as string[],
	} as MiMeta;
	const meta = { ...metaInitial };

	function updateMeta(newMeta: Partial<MiMeta>): void {
		for (const key in meta) {
			delete (meta as any)[key];
		}
		Object.assign(meta, newMeta);
	}

	beforeAll(async () => {
		const app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		})
			.overrideProvider(DownloadService).useValue({
				async downloadUrl(url: string, path: string): Promise<{ filename: string }> {
					if (url.endsWith('.png')) {
						fs.copyFileSync(
							_dirname + '/../resources/hw.png',
							path,
						);
					}
					return {
						filename: 'dummy.tmp',
					};
				},
			})
			.overrideProvider(DI.meta).useFactory({ factory: () => meta })
			.compile();

		await app.init();
		app.enableShutdownHooks();

		userProfilesRepository = app.get(DI.userProfilesRepository);
		usersRepository = app.get(DI.usersRepository);

		noteService = app.get<ApNoteService>(ApNoteService);
		personService = app.get<ApPersonService>(ApPersonService);
		rendererService = app.get<ApRendererService>(ApRendererService);
		imageService = app.get<ApImageService>(ApImageService);
		jsonLdService = app.get<JsonLdService>(JsonLdService);
		resolver = new MockResolver(await app.resolve<LoggerService>(LoggerService));

		federatedInstanceService = app.get<FederatedInstanceService>(FederatedInstanceService);
		cacheService = app.get<CacheService>(CacheService);
		httpRequestService = app.get<HttpRequestService>(HttpRequestService);
		avatarDecorationService = app.get<AvatarDecorationService>(AvatarDecorationService);
		customEmojiService = app.get<CustomEmojiService>(CustomEmojiService);
		emojisRepository = app.get<EmojisRepository>(DI.emojisRepository);
	});

	beforeEach(() => {
		resolver.clear();
		// restoreMocks がテストごとに spy を戻すため、都度張り直す
		vi.spyOn(federatedInstanceService, 'fetch').mockResolvedValue(null);
	});

	describe('Parse minimum object', () => {
		const actor = createRandomActor();

		const post = {
			'@context': 'https://www.w3.org/ns/activitystreams',
			id: `${host}/users/${secureRndstr(8)}`,
			type: 'Note',
			attributedTo: actor.id,
			to: 'https://www.w3.org/ns/activitystreams#Public',
			content: 'あ',
		};

		test('Minimum Actor', async () => {
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.deepStrictEqual(user.uri, actor.id);
			assert.deepStrictEqual(user.username, actor.preferredUsername);
			assert.deepStrictEqual(user.inbox, actor.inbox);
		});

		test('Minimum Note', async () => {
			resolver.register(actor.id, actor);
			resolver.register(post.id, post);

			const note = await noteService.createNote(post.id, undefined, resolver, true);

			assert.deepStrictEqual(note?.uri, post.id);
			assert.deepStrictEqual(note.visibility, 'public');
			assert.deepStrictEqual(note.text, post.content);
		});
	});

	describe('Name field', () => {
		test('Truncate long name', async () => {
			const actor = {
				...createRandomActor(),
				name: secureRndstr(129),
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.deepStrictEqual(user.name, actor.name.slice(0, 128));
		});

		test('Normalize empty name', async () => {
			const actor = {
				...createRandomActor(),
				name: '',
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.name, null);
		});
	});

	describe('alsoKnownAs field', () => {
		test('Handle alsoKnownAs as an array', async () => {
			const actor = {
				...createRandomActor(),
				alsoKnownAs: ['https://example.com/users/alice', 'https://example.com/users/alice2'],
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.deepStrictEqual(user.alsoKnownAs, actor.alsoKnownAs);
		});

		test('Handle alsoKnownAs as a string', async () => {
			const actor = {
				...createRandomActor(),
				alsoKnownAs: 'https://example.com/users/alice',
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.deepStrictEqual(user.alsoKnownAs, [actor.alsoKnownAs]);
		});

		test('Update person with alsoKnownAs as a string', async () => {
			const actor = createRandomActor();
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);

			const updatedActor = {
				...actor,
				alsoKnownAs: 'https://example.com/users/alice',
			};
			resolver.register(actor.id, updatedActor);

			await personService.updatePerson(actor.id, resolver, updatedActor);

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.deepStrictEqual(updatedUser?.alsoKnownAs, [updatedActor.alsoKnownAs]);
		});
	});

	describe('actor published', () => {
		test('createPerson は actor.published を登録日として保存する', async () => {
			const actor = {
				...createRandomActor(),
				published: '2020-01-02T03:04:05.000Z',
			};
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.registeredAt?.toISOString(), actor.published);
		});

		test('updatePerson は actor.published を登録日へ反映する', async () => {
			const actor = createRandomActor();
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);
			assert.strictEqual(user.registeredAt, null);

			const updatedActor = {
				...actor,
				published: '2021-02-03T04:05:06.000Z',
			};
			resolver.register(actor.id, updatedActor);

			await personService.updatePerson(actor.id, resolver, updatedActor);

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.strictEqual(updatedUser?.registeredAt?.toISOString(), updatedActor.published);
		});

		test('updatePerson は文字列でない published を無視する', async () => {
			const actor = createRandomActor();
			resolver.register(actor.id, actor);
			await personService.createPerson(actor.id, resolver);

			const updatedActor = {
				...actor,
				published: { toString: null },
			} as unknown as NonTransientIActor;
			resolver.register(actor.id, updatedActor);

			await personService.updatePerson(actor.id, resolver, updatedActor);

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.strictEqual(updatedUser?.registeredAt, null);
		});

		test('updatePerson で published が省略されても登録日を保持する', async () => {
			const actor = {
				...createRandomActor(),
				published: '2020-01-02T03:04:05.000Z',
			};
			resolver.register(actor.id, actor);
			await personService.createPerson(actor.id, resolver);

			const updatedActor = createRandomActor();
			updatedActor.id = actor.id;
			updatedActor.preferredUsername = actor.preferredUsername;
			updatedActor.inbox = actor.inbox;
			updatedActor.outbox = actor.outbox;
			resolver.register(actor.id, updatedActor);

			const updateSpy = vi.spyOn(usersRepository, 'update');
			const cacheDeleteSpy = vi.spyOn(cacheService.uriPersonCache, 'delete');
			await personService.updatePerson(actor.id, resolver, updatedActor);

			const userUpdates = updateSpy.mock.calls
				.map(([, updates]) => updates as Record<string, unknown>)
				.find(updates => updates.lastFetchedAt instanceof Date);
			assert.ok(userUpdates);
			assert.strictEqual('registeredAt' in userUpdates, false);
			assert.ok(cacheDeleteSpy.mock.calls.some(([key]) => key === actor.id));

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.strictEqual(updatedUser?.registeredAt?.toISOString(), actor.published);
		});
	});

	describe('Misskey API createdAt fallback', () => {
		function mockMisskeyApiUser(actor: NonTransientIActor, createdAt: string | null, overrides: Record<string, unknown> = {}) {
			vi.spyOn(httpRequestService, 'send').mockResolvedValue({
				ok: true,
				json: async () => ({
					id: actor.id.split('/users/')[1],
					username: actor.preferredUsername,
					host: null,
					createdAt,
					avatarDecorations: [],
					...overrides,
				}),
			} as any);
		}

		test('createPerson は published が無いとき Misskey API の createdAt を登録日として保存する', async () => {
			const actor = {
				...createRandomActor(),
				_misskey_requireSigninToViewContents: false,
			};
			const createdAt = '2023-01-02T03:04:05.000Z';
			mockMisskeyApiUser(actor, createdAt);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.registeredAt?.toISOString(), createdAt);
		});

		test('updatePerson は published が無いとき Misskey API の createdAt を登録日へ反映する', async () => {
			const actor = {
				...createRandomActor(),
				_misskey_requireSigninToViewContents: false,
			};
			mockMisskeyApiUser(actor, null);
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);
			assert.strictEqual(user.registeredAt, null);

			const createdAt = '2021-02-03T04:05:06.000Z';
			mockMisskeyApiUser(actor, createdAt);
			await personService.updatePerson(actor.id, resolver, actor);

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.strictEqual(updatedUser?.registeredAt?.toISOString(), createdAt);
		});

		test('updatePerson は取得済みの登録日を Misskey API の createdAt で上書きしない', async () => {
			const actor = {
				...createRandomActor(),
				published: '2020-01-02T03:04:05.000Z',
			};
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);
			assert.strictEqual(user.registeredAt?.toISOString(), actor.published);

			const updatedActor = {
				...actor,
				_misskey_requireSigninToViewContents: false,
			};
			delete (updatedActor as { published?: unknown }).published;
			mockMisskeyApiUser(updatedActor, '2023-01-02T03:04:05.000Z');

			await personService.updatePerson(actor.id, resolver, updatedActor);

			const updatedUser = await personService.fetchPerson(actor.id);
			assert.strictEqual(updatedUser?.registeredAt?.toISOString(), actor.published);
		});

		test('createPerson は actor.published を Misskey API の createdAt より優先する', async () => {
			const actor = {
				...createRandomActor(),
				_misskey_requireSigninToViewContents: false,
				published: '2020-01-02T03:04:05.000Z',
			};
			mockMisskeyApiUser(actor, '2023-01-02T03:04:05.000Z');
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.registeredAt?.toISOString(), actor.published);
		});

		test('createPerson は別ユーザーの Misskey API レスポンスを登録日に使わない', async () => {
			const actor = {
				...createRandomActor(),
				_misskey_requireSigninToViewContents: false,
			};
			mockMisskeyApiUser(actor, '2023-01-02T03:04:05.000Z', { id: 'anotheruser' });
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.registeredAt, null);
		});
	});

	describe('remote avatar decoration metadata', () => {
		function mockMisskeyApiWithDecorations(actor: NonTransientIActor, decorations: Record<string, unknown>[], catalog: () => unknown[]) {
			const origin = new URL(actor.id).origin;
			return vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === `${origin}/api/users/show`) {
					return {
						ok: true,
						json: async () => ({
							id: actor.id.split('/users/')[1],
							username: actor.preferredUsername,
							host: null,
							createdAt: null,
							avatarDecorations: decorations,
						}),
					} as any;
				}
				if (url === `${origin}/api/get-avatar-decorations`) {
					return {
						ok: true,
						json: async () => catalog(),
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});
		}

		function remoteDecoration(actorHost: string, id: string): Record<string, unknown> {
			return {
				id,
				url: `${actorHost}/files/${id}.png`,
			};
		}

		test('createPerson は catalog の名前と説明を取り込む', async () => {
			const actorHost = 'https://deco-catalog.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = remoteDecoration(actorHost, 'deco1');
			mockMisskeyApiWithDecorations(actor, [decoration], () => [{
				id: 'deco1',
				name: '原本のデコレーション',
				description: 'remote catalog description',
				category: 'remote category',
				url: decoration.url,
			}]);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations[0]?.id, 'deco1');
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco1');
			assert.strictEqual(stored?.name, '原本のデコレーション');
			assert.strictEqual(stored?.description, 'remote catalog description');
			assert.strictEqual(stored?.category, 'remote category');
			assert.strictEqual(stored?.host, 'deco-catalog.test');
			assert.strictEqual(stored?.isRemote, true);
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('createPerson は users/show が拒否されても actor のデコレーションを取り込む', async () => {
			const actorHost = 'https://deco-actor.test';
			const decoration = remoteDecoration(actorHost, 'deco-actor');
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
				_misskey_avatarDecorations: [decoration],
			};
			const origin = new URL(actor.id).origin;
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === `${origin}/api/users/show`) {
					return {
						ok: false,
						text: async () => 'not found',
					} as any;
				}
				if (url === `${origin}/api/get-avatar-decorations`) {
					return {
						ok: true,
						json: async () => [{
							id: 'deco-actor',
							name: 'actor decoration',
							description: 'from actor',
							url: decoration.url,
						}],
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations[0]?.id, 'deco-actor');
		});

		test('外部CDNのURLでもcatalogのURL一致なら取り込む', async () => {
			const actorHost = 'https://deco-cdn.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = {
				id: 'deco-cdn',
				url: 'https://media.example.net/files/deco-cdn.png',
			};
			mockMisskeyApiWithDecorations(actor, [decoration], () => [{
				id: 'deco-cdn',
				name: 'CDN decoration',
				description: 'served from object storage',
				url: decoration.url,
			}]);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations[0]?.id, 'deco-cdn');
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco-cdn');
			assert.strictEqual(stored?.name, 'CDN decoration');
			assert.strictEqual(stored?.url, decoration.url);
			assert.strictEqual(stored?.host, 'deco-cdn.test');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('中継サーバーのfallback名は由来hostのcatalogまで辿って解決する', async () => {
			const actorHost = 'https://deco-relay.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = {
				id: 'deco-transitive',
				url: 'https://storage.example.net/files/deco-transitive.png',
			};
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === 'https://deco-relay.test/api/users/show') {
					return {
						ok: true,
						json: async () => ({
							id: actor.id.split('/users/')[1],
							username: actor.preferredUsername,
							host: null,
							createdAt: null,
							avatarDecorations: [decoration],
						}),
					} as any;
				}
				if (url === 'https://deco-relay.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: 'import_deco-origin.test_deco-transitive',
							description: 'Imported from deco-origin.test',
							category: null,
							url: decoration.url,
						}],
					} as any;
				}
				if (url === 'https://deco-origin.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: 'かがみひらかない',
							description: 'origin metadata',
							category: '年末年始',
							url: decoration.url,
						}],
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations[0]?.id, decoration.id);
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.name, 'かがみひらかない');
			assert.strictEqual(stored?.description, 'origin metadata');
			assert.strictEqual(stored?.category, '年末年始');
			assert.strictEqual(stored?.host, 'deco-origin.test');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('取り込み済みのfallback名も由来hostのcatalogで更新する', async () => {
			const actorHost = 'https://deco-relay-existing.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = {
				id: 'deco-transitive-existing',
				url: 'https://storage.example.net/files/deco-transitive-existing.png',
			};
			await avatarDecorationService.create({
				id: decoration.id,
				updatedAt: null,
				url: decoration.url,
				name: 'import_deco-origin-existing.test_deco-transitive-existing',
				description: 'Imported from deco-origin-existing.test',
				category: null,
				host: 'deco-relay-existing.test',
				isRemote: true,
				isRemoteMetadataPending: false,
			});
			avatarDecorationService.cache.delete();
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === 'https://deco-relay-existing.test/api/users/show') {
					return {
						ok: true,
						json: async () => ({
							id: actor.id.split('/users/')[1],
							username: actor.preferredUsername,
							host: null,
							createdAt: null,
							avatarDecorations: [decoration],
						}),
					} as any;
				}
				if (url === 'https://deco-relay-existing.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: 'import_deco-origin-existing.test_deco-transitive-existing',
							description: 'Imported from deco-origin-existing.test',
							category: null,
							url: decoration.url,
						}],
					} as any;
				}
				if (url === 'https://deco-origin-existing.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: '原本の装飾名',
							description: 'resolved through relay',
							category: 'origin category',
							url: decoration.url,
						}],
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});
			resolver.register(actor.id, actor);

			await personService.createPerson(actor.id, resolver);

			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.name, '原本の装飾名');
			assert.strictEqual(stored?.description, 'resolved through relay');
			assert.strictEqual(stored?.category, 'origin category');
			assert.strictEqual(stored?.host, 'deco-origin-existing.test');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('catalogから消えた既存fallbackでも由来hostを照会する', async () => {
			const decoration = {
				id: 'deco-relay-missing',
				url: 'https://storage.example.net/files/deco-relay-missing.png',
			};
			await avatarDecorationService.create({
				id: decoration.id,
				updatedAt: null,
				url: decoration.url,
				name: 'import_deco-missing-origin.test_deco-relay-missing',
				description: 'Imported from deco-missing-origin.test',
				category: null,
				host: 'deco-missing-relay.test',
				isRemote: true,
				isRemoteMetadataPending: false,
			});
			avatarDecorationService.cache.delete();
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === 'https://deco-missing-relay.test/api/get-avatar-decorations') {
					return { ok: true, json: async () => [] } as any;
				}
				if (url === 'https://deco-missing-origin.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: 'catalogから消えても解決した名前',
							description: 'resolved from origin',
							category: 'origin category',
							url: decoration.url,
						}],
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});

			const storedBefore = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			const updated = await avatarDecorationService.syncRemoteAvatarDecorationMetadata('deco-missing-relay.test', [storedBefore!]);

			assert.strictEqual(updated, 1);
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.name, 'catalogから消えても解決した名前');
			assert.strictEqual(stored?.host, 'deco-missing-origin.test');
		});

		test('catalogで画像が差し替えられた既存fallbackはmetadataで更新しない', async () => {
			const decoration = {
				id: 'deco-image-replaced',
				url: 'https://deco-image-replaced.test/files/old.png',
			};
			await avatarDecorationService.create({
				id: decoration.id,
				updatedAt: null,
				url: decoration.url,
				name: 'import_deco-image-replaced.test_deco-image-replaced',
				description: 'Imported from deco-image-replaced.test',
				category: null,
				host: 'deco-image-replaced.test',
				isRemote: true,
				isRemoteMetadataPending: true,
			});
			avatarDecorationService.cache.delete();
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === 'https://deco-image-replaced.test/api/get-avatar-decorations') {
					return {
						ok: true,
						json: async () => [{
							id: decoration.id,
							name: '差し替え後の名前',
							description: 'must not be applied to the old image',
							url: 'https://deco-image-replaced.test/files/new.png',
						}],
					} as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});

			const storedBefore = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			const updated = await avatarDecorationService.syncRemoteAvatarDecorationMetadata('deco-image-replaced.test', [storedBefore!]);

			assert.strictEqual(updated, 0);
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.name, 'import_deco-image-replaced.test_deco-image-replaced');
			assert.strictEqual(stored?.isRemoteMetadataPending, true);
		});

		test('連合を拒否した由来hostにはfallback解決のrequestを送らない', async () => {
			updateMeta({ ...metaInitial, blockedHosts: ['deco-blocked-origin.test'] });
			try {
				const actorHost = 'https://deco-blocked-relay.test';
				const actor = {
					...createRandomActor({ actorHost }),
					_misskey_requireSigninToViewContents: false,
				};
				const decoration = {
					id: 'deco-blocked-origin-target',
					url: 'https://storage.example.net/files/deco-blocked-origin-target.png',
				};
				const requestedUrls: string[] = [];
				vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
					requestedUrls.push(String(url));
					if (url === 'https://deco-blocked-relay.test/api/users/show') {
						return {
							ok: true,
							json: async () => ({
								id: actor.id.split('/users/')[1],
								username: actor.preferredUsername,
								host: null,
								createdAt: null,
								avatarDecorations: [decoration],
							}),
						} as any;
					}
					if (url === 'https://deco-blocked-relay.test/api/get-avatar-decorations') {
						return {
							ok: true,
							json: async () => [{
								id: decoration.id,
								name: 'import_deco-blocked-origin.test:443_deco-blocked-origin-target',
								description: 'Imported from deco-blocked-origin.test:443',
								category: null,
								url: decoration.url,
							}],
						} as any;
					}
					throw new Error(`unexpected request: ${url}`);
				});
				resolver.register(actor.id, actor);

				await personService.createPerson(actor.id, resolver);

				assert.strictEqual(requestedUrls.some(url => new URL(url).hostname === 'deco-blocked-origin.test'), false);
				const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
				assert.strictEqual(stored?.isRemoteMetadataPending, true);
			} finally {
				updateMeta(metaInitial);
			}
		});

		test('末尾ドット付きhostでも正規化後のhostで後続補完できる', async () => {
			const decoration = {
				id: 'deco-trailing-dot',
				url: 'https://deco-trailing-dot.test./files/deco-trailing-dot.png',
			};
			let catalog: unknown[] = [];
			vi.spyOn(httpRequestService, 'send').mockImplementation(async (url) => {
				if (url === 'https://deco-trailing-dot.test/api/get-avatar-decorations') {
					return { ok: true, json: async () => catalog } as any;
				}
				throw new Error(`unexpected request: ${url}`);
			});

			const first = await avatarDecorationService.resolveRemoteAvatarDecorations('deco-trailing-dot.test.', [decoration]);
			assert.strictEqual(first?.[0]?.id, decoration.id);
			let stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.host, 'deco-trailing-dot.test');
			assert.strictEqual(stored?.isRemoteMetadataPending, true);

			catalog = [{
				id: decoration.id,
				name: '末尾ドット後に解決した名前',
				description: 'resolved after normalization',
				url: decoration.url,
			}];
			(avatarDecorationService as any).remoteCatalogCache.clear();
			const second = await avatarDecorationService.resolveRemoteAvatarDecorations('deco-trailing-dot.test.', [decoration]);

			assert.strictEqual(second?.[0]?.id, decoration.id);
			stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === decoration.id);
			assert.strictEqual(stored?.name, '末尾ドット後に解決した名前');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('外部CDNのURLがcatalogに無いときは最新catalogへ再確認する', async () => {
			const actorHost = 'https://deco-cdn-refresh.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = {
				id: 'deco-cdn-refresh',
				url: 'https://media.example.net/files/deco-cdn-refresh.png',
			};
			let catalogCalls = 0;
			mockMisskeyApiWithDecorations(actor, [decoration], () => {
				catalogCalls++;
				return catalogCalls === 1 ? [] : [{
					id: 'deco-cdn-refresh',
					name: 'new CDN decoration',
					description: 'added after the cached catalog',
					url: decoration.url,
				}];
			});
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(catalogCalls, 2);
			assert.strictEqual(user.avatarDecorations[0]?.id, 'deco-cdn-refresh');
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco-cdn-refresh');
			assert.strictEqual(stored?.name, 'new CDN decoration');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('外部CDNでもcatalogのURL不一致なら取り込まない', async () => {
			const actorHost = 'https://deco-mismatch.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decoration = {
				id: 'deco-mismatch',
				url: 'https://evil.example.net/files/deco-mismatch.png',
			};
			mockMisskeyApiWithDecorations(actor, [decoration], () => [{
				id: 'deco-mismatch',
				name: 'catalog decoration',
				url: 'https://media.example.net/files/deco-mismatch.png',
			}]);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations.length, 0);
			assert.strictEqual((await avatarDecorationService.getAll(true)).some(deco => deco.id === 'deco-mismatch'), false);
		});

		test('catalog に無い id は fallback 名で pending のまま取り込む', async () => {
			const actorHost = 'https://deco-fallback.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			mockMisskeyApiWithDecorations(actor, [remoteDecoration(actorHost, 'deco2')], () => []);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations[0]?.id, 'deco2');
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco2');
			assert.strictEqual(stored?.name, 'import_deco-fallback.test_deco2');
			assert.strictEqual(stored?.host, 'deco-fallback.test');
			assert.strictEqual(stored?.isRemote, true);
			assert.strictEqual(stored?.isRemoteMetadataPending, true);
		});

		test('pending の decoration は後の更新で catalog metadataへ解決する', async () => {
			const actorHost = 'https://deco-retry.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			let catalog: unknown[] = [];
			mockMisskeyApiWithDecorations(actor, [remoteDecoration(actorHost, 'deco3')], () => catalog);
			resolver.register(actor.id, actor);
			await personService.createPerson(actor.id, resolver);

			catalog = [{
				id: 'deco3',
				name: '後から解決した名前',
				description: 'resolved later',
				category: null,
				url: 'https://deco-retry.test/files/deco3.png',
			}];
			(avatarDecorationService as any).remoteCatalogCache.clear();
			await personService.updatePerson(actor.id, resolver, actor);

			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco3');
			assert.strictEqual(stored?.name, '後から解決した名前');
			assert.strictEqual(stored?.description, 'resolved later');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('別hostのpending decorationはcatalogのmetadataで上書きしない', async () => {
			const actorHost = 'https://deco-attacker.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			const decorationUrl = 'https://deco-origin.test/files/deco5.png';
			await avatarDecorationService.create({
				id: 'deco5',
				updatedAt: null,
				url: decorationUrl,
				name: 'import_deco-origin.test_deco5',
				description: 'pending metadata',
				category: null,
				host: 'deco-origin.test',
				isRemote: true,
				isRemoteMetadataPending: true,
			});
			mockMisskeyApiWithDecorations(actor, [{ id: 'deco5', url: decorationUrl }], () => [{
				id: 'deco5',
				name: 'overwrite attempt',
				description: 'must not win',
			}]);
			resolver.register(actor.id, actor);

			await personService.createPerson(actor.id, resolver);

			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco5');
			assert.strictEqual(stored?.name, 'import_deco-origin.test_deco5');
			assert.strictEqual(stored?.description, 'pending metadata');
			assert.strictEqual(stored?.isRemoteMetadataPending, true);
		});

		test('利用ロールだけの管理者更新ではpendingを解除しない', async () => {
			await avatarDecorationService.create({
				id: 'deco6',
				updatedAt: null,
				url: 'https://deco-origin.test/files/deco6.png',
				name: 'import_deco-origin.test_deco6',
				description: 'pending metadata',
				category: null,
				host: 'deco-origin.test',
				isRemote: true,
				isRemoteMetadataPending: true,
			});
			const moderator = await createRandomRemoteUser(resolver, personService);

			await avatarDecorationService.update('deco6', {
				name: 'import_deco-origin.test_deco6',
				description: 'pending metadata',
				url: undefined,
				roleIdsThatCanBeUsedThisDecoration: ['role1'],
				category: '',
			}, moderator);

			let stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco6');
			assert.strictEqual(stored?.isRemoteMetadataPending, true);

			await avatarDecorationService.update('deco6', {
				name: 'manual name',
				description: undefined,
				url: undefined,
				roleIdsThatCanBeUsedThisDecoration: undefined,
				category: undefined,
			}, moderator);

			stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco6');
			assert.strictEqual(stored?.isRemoteMetadataPending, false);
		});

		test('local decoration と id が衝突しても上書きしない', async () => {
			const actorHost = 'https://deco-collision.test';
			const actor = {
				...createRandomActor({ actorHost }),
				_misskey_requireSigninToViewContents: false,
			};
			await avatarDecorationService.create({
				id: 'deco4',
				url: `${actorHost}/files/local.png`,
				name: 'local decoration',
				description: 'local',
				host: null,
			});
			mockMisskeyApiWithDecorations(actor, [remoteDecoration(actorHost, 'deco4')], () => [{
				id: 'deco4',
				name: 'remote overwrite attempt',
				description: 'must not win',
			}]);
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.avatarDecorations.length, 0);
			const stored = (await avatarDecorationService.getAll(true)).find(deco => deco.id === 'deco4');
			assert.strictEqual(stored?.name, 'local decoration');
			assert.strictEqual(stored?.host, null);
		});
	});

	describe('person.url', () => {
		test('同一ホストの url は更新できる', async () => {
			const actor = createRandomActor();
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);

			const updated = { ...actor, url: `${host}/@someone` };
			resolver.register(actor.id, updated);

			await assert.doesNotReject(() => personService.updatePerson(actor.id, resolver, updated));

			const profile = await userProfilesRepository.findOneByOrFail({ userId: user.id });
			assert.strictEqual(profile.url, updated.url);
		});

		test('別ホストの url でも更新を止めず、装飾の取得先は actor のホストを使う', async () => {
			const actor = {
				...createRandomActor(),
				_misskey_requireSigninToViewContents: false,
			};
			const sendSpy = vi.spyOn(httpRequestService, 'send').mockResolvedValue({
				ok: true,
				json: async () => ({
					id: actor.id.split('/users/')[1],
					username: actor.preferredUsername,
					host: null,
					createdAt: null,
					avatarDecorations: [],
				}),
			} as any);
			resolver.register(actor.id, actor);
			const user = await personService.createPerson(actor.id, resolver);

			sendSpy.mockClear();

			const updated = { ...actor, url: 'https://profile.example/@someone' };
			resolver.register(actor.id, updated);

			await assert.doesNotReject(() => personService.updatePerson(actor.id, resolver, updated));

			const profile = await userProfilesRepository.findOneByOrFail({ userId: user.id });
			assert.strictEqual(profile.url, updated.url);
			// 装飾取り込みの fetch 先は person.url ではなく actor のホスト
			assert.ok(sendSpy.mock.calls.some(([url]) => url === 'https://host1.test/api/users/show'));
			assert.ok(!sendSpy.mock.calls.some(([url]) => typeof url === 'string' && url.startsWith('https://profile.example/')));
		});

		test('https でない url は拒否する', async () => {
			const actor = createRandomActor();
			resolver.register(actor.id, actor);
			await personService.createPerson(actor.id, resolver);

			const updated = { ...actor, url: 'ftp://host1.test/@someone' };
			resolver.register(actor.id, updated);

			await assert.rejects(() => personService.updatePerson(actor.id, resolver, updated), /unexpected schema of person url/);
		});
	});

	describe('Collection visibility', () => {
		test('Public following/followers', async () => {
			const actor = createRandomActor();
			actor.following = {
				id: `${actor.id}/following`,
				type: 'OrderedCollection',
				totalItems: 0,
				first: `${actor.id}/following?page=1`,
			};
			actor.followers = `${actor.id}/followers`;

			resolver.register(actor.id, actor);
			resolver.register(actor.followers, {
				id: actor.followers,
				type: 'OrderedCollection',
				totalItems: 0,
				first: `${actor.followers}?page=1`,
			});

			const user = await personService.createPerson(actor.id, resolver);
			const userProfile = await userProfilesRepository.findOneByOrFail({ userId: user.id });

			assert.deepStrictEqual(userProfile.followingVisibility, 'public');
			assert.deepStrictEqual(userProfile.followersVisibility, 'public');
		});

		test('Private following/followers', async () => {
			const actor = createRandomActor();
			actor.following = {
				id: `${actor.id}/following`,
				type: 'OrderedCollection',
				totalItems: 0,
				// first: …
			};
			actor.followers = `${actor.id}/followers`;

			resolver.register(actor.id, actor);
			//resolver.register(actor.followers, { … });

			const user = await personService.createPerson(actor.id, resolver);
			const userProfile = await userProfilesRepository.findOneByOrFail({ userId: user.id });

			assert.deepStrictEqual(userProfile.followingVisibility, 'private');
			assert.deepStrictEqual(userProfile.followersVisibility, 'private');
		});

		test('Counts are read from the same collection fetches', async () => {
			const actor = createRandomActor();
			actor.following = `${actor.id}/following`;
			actor.followers = `${actor.id}/followers`;

			resolver.register(actor.id, actor);
			resolver.register(actor.following, { id: actor.following, type: 'OrderedCollection', totalItems: 3, first: `${actor.following}?page=1` });
			resolver.register(actor.followers, { id: actor.followers, type: 'OrderedCollection', totalItems: '5', first: `${actor.followers}?page=1` } as any);
			resolver.register(actor.outbox as string, { id: actor.outbox, type: 'OrderedCollection', totalItems: 7, first: `${actor.outbox}?page=1` });

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.followingCount, 3);
			// 文字列で届いた件数も読む
			assert.strictEqual(user.followersCount, 5);
			assert.strictEqual(user.notesCount, 7);
			// 各コレクションは一度だけ取得する
			assert.deepStrictEqual(resolver.remoteGetTrials(), [actor.id, actor.following, actor.followers, actor.outbox]);
		});

		test('A failing outbox does not affect following/followers visibility', async () => {
			const actor = createRandomActor();
			actor.followers = `${actor.id}/followers`;

			resolver.register(actor.id, actor);
			resolver.register(actor.followers, { id: actor.followers, type: 'OrderedCollection', totalItems: 2, first: `${actor.followers}?page=1` });
			// outbox は登録しないので取得に失敗する

			const user = await personService.createPerson(actor.id, resolver);
			const userProfile = await userProfilesRepository.findOneByOrFail({ userId: user.id });

			assert.deepStrictEqual(userProfile.followersVisibility, 'public');
			assert.strictEqual(user.followersCount, 2);
			assert.strictEqual(user.notesCount, 0);
		});
	});

	describe('Renderer', () => {
		test('Render an announce with visibility: followers', () => {
			rendererService.renderAnnounce('https://example.com/notes/00example', {
				id: genAidx(Date.now()),
				visibility: 'followers',
			} as MiNote);
		});

		test('Render an announce with visibility: public_non_ltl as public', () => {
			const announce = rendererService.renderAnnounce('https://example.com/notes/00example', {
				id: genAidx(Date.now()),
				visibility: 'public_non_ltl',
			} as MiNote);
			assert.deepStrictEqual(announce.to, ['https://www.w3.org/ns/activitystreams#Public']);
		});
	});

	describe('Featured', () => {
		test('Fetch featured notes from IActor', async () => {
			const actor = createRandomActor();
			actor.featured = `${actor.id}/collections/featured`;

			const featured = createRandomFeaturedCollection(actor, 5);

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);

			await personService.createPerson(actor.id, resolver);

			// All notes in `featured` are same-origin, no need to fetch notes again
			// outbox は件数を読むために取得する
			assert.deepStrictEqual(resolver.remoteGetTrials(), [actor.id, actor.outbox, actor.featured]);

			// Created notes without resolving anything
			for (const item of featured.items as IPost[]) {
				const note = await noteService.fetchNote(item);
				assert.ok(note);
				assert.strictEqual(note.text, 'test test foo');
				assert.strictEqual(note.uri, item.id);
			}
		});

		test('Ignore featured notes from IActor pointing to another remote server', async () => {
			const actor1 = createRandomActor();
			actor1.featured = `${actor1.id}/collections/featured`;
			const actor2 = createRandomActor({ actorHost: 'https://host2.test' });

			const actor2Note = createRandomNote(actor2);
			const featured = createRandomFeaturedCollection(actor1, 0);
			(featured.items as IPost[]).push({
				...actor2Note,
				content: 'test test bar', // fraud!
			});

			resolver.register(actor1.id, actor1);
			resolver.register(actor1.featured, featured);
			resolver.register(actor2.id, actor2);
			resolver.register(actor2Note.id, actor2Note);

			await personService.createPerson(actor1.id, resolver);

			// actor2Note is from a different server and must not be fetched
			assert.deepStrictEqual(
				resolver.remoteGetTrials(),
				[actor1.id, actor1.outbox, actor1.featured],
			);

			const note = await noteService.fetchNote(actor2Note.id);
			assert.strictEqual(note, null);
		});

		test('Ignore featured collection on another remote server', async () => {
			const actor = createRandomActor();
			actor.featured = 'https://host2.test/collections/featured';

			const featured = createRandomFeaturedCollection(actor, 5);

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);

			await personService.createPerson(actor.id, resolver);

			// outbox は件数を読むために取得する
			assert.deepStrictEqual(resolver.remoteGetTrials(), [actor.id, actor.outbox]);
		});

		test('Limit the number of featured items to resolve', async () => {
			const actor = createRandomActor();
			actor.featured = `${actor.id}/collections/featured`;

			const notes = createRandomNotes(actor, 300);
			const featured: ICollection = {
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'Collection',
				id: actor.featured,
				totalItems: notes.length,
				items: notes.map(note => note.id),
			};

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);
			for (const note of notes) {
				resolver.register(note.id, note);
			}

			await personService.createPerson(actor.id, resolver);

			// Only the first 5 notes are fetched
			assert.deepStrictEqual(
				resolver.remoteGetTrials(),
				[actor.id, actor.outbox, actor.featured, ...notes.slice(0, 5).map(note => note.id)],
			);
		});

		test('Fetch a note that is a featured note of the attributed actor', async () => {
			const actor = createRandomActor();
			actor.featured = `${actor.id}/collections/featured`;

			const featured = createRandomFeaturedCollection(actor, 5);
			const firstNote = (featured.items as NonTransientIPost[])[0];

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);
			resolver.register(firstNote.id, firstNote);

			const note = await noteService.createNote(firstNote.id as string, undefined, resolver);
			assert.strictEqual(note?.uri, firstNote.id);
		});
	});

	describe('Quote', () => {
		test('Resolve the quoted note with the same resolver', async () => {
			const actor = createRandomActor();
			const quoted = createRandomNote(actor);
			const note: NonTransientIPost = {
				...createRandomNote(actor),
				_misskey_quote: quoted.id,
			};

			resolver.register(actor.id, actor);
			resolver.register(quoted.id, quoted);
			resolver.register(note.id, note);

			const created = await noteService.createNote(note.id, undefined, resolver, true);
			assert.ok(created);
			assert.ok(created.renoteId);

			// The quoted note is fetched through the given resolver,
			// so that the recursion limit applies to the whole quote chain
			assert.ok(resolver.remoteGetTrials().includes(quoted.id));

			const quotedNote = await noteService.fetchNote(quoted.id);
			assert.strictEqual(created.renoteId, quotedNote?.id);
		});
	});

	describe('Images', () => {
		test('Render image document with dimensions', () => {
			const rendered = rendererService.renderDocument({
				id: genAidx(Date.now()),
				type: 'image/png',
				webpublicType: null,
				url: 'https://example.test/files/image.png',
				webpublicUrl: null,
				comment: null,
				isSensitive: false,
				properties: { width: 3600, height: 1890 },
				uri: null,
				userHost: null,
				isLink: false,
				webpublicAccessKey: null,
			} as MiDriveFile);

			assert.strictEqual(rendered.type, 'Document');
			assert.strictEqual(rendered.mediaType, 'image/png');
			assert.strictEqual(rendered.width, 3600);
			assert.strictEqual(rendered.height, 1890);
		});

		test('Create images', async () => {
			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && !driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && !sensitiveDriveFile.isLink);
		});

		test('cacheRemoteFiles=false disables caching', async () => {
			updateMeta({ ...metaInitial, cacheRemoteFiles: false });

			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && sensitiveDriveFile.isLink);
		});

		test('cacheRemoteSensitiveFiles=false only affects sensitive files', async () => {
			updateMeta({ ...metaInitial, cacheRemoteSensitiveFiles: false });

			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && !driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && sensitiveDriveFile.isLink);
		});

		test('Link is not an attachment files', async () => {
			const linkObject: IObject = {
				type: 'Link',
				href: 'https://example.com/',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				linkObject,
			);
			assert.strictEqual(driveFile, null);
		});
	});

	describe('JSON-LD', () => {
		test('Compaction', async () => {
			const jsonLd = jsonLdService.use();

			const object = {
				'@context': [
					'https://www.w3.org/ns/activitystreams',
					{
						_misskey_quote: 'https://misskey-hub.net/ns#_misskey_quote',
						unknown: 'https://example.org/ns#unknown',
						undefined: null,
					},
				],
				id: 'https://example.com/notes/42',
				type: 'Note',
				attributedTo: 'https://example.com/users/1',
				to: ['https://www.w3.org/ns/activitystreams#Public'],
				content: 'test test foo',
				_misskey_quote: 'https://example.com/notes/1',
				unknown: 'test test bar',
				undefined: 'test test baz',
			};
			const compacted = await jsonLd.compact(object);

			assert.deepStrictEqual(compacted, {
				'@context': CONTEXT,
				id: 'https://example.com/notes/42',
				type: 'Note',
				attributedTo: 'https://example.com/users/1',
				to: 'as:Public',
				content: 'test test foo',
				_misskey_quote: 'https://example.com/notes/1',
				'https://example.org/ns#unknown': 'test test bar',
				// undefined: 'test test baz',
			});
		});
	});

	describe('extractEmojis', () => {
		test('負キャッシュされたリモート絵文字も登録後に解決できる', async () => {
			const name = `emoji${secureRndstr(8).toLowerCase()}`;
			const host = 'remote.example';
			const url = `https://${host}/${name}.png`;

			try {
				assert.strictEqual(await customEmojiService.populateEmoji(`${name}@${host}`, null), null);

				const tag: IApEmoji = {
					type: 'Emoji',
					name: `:${name}:`,
					host,
					updated: new Date().toISOString(),
					keywords: [],
					icon: { type: 'Image', url },
				};
				await noteService.extractEmojis([tag], host);

				assert.strictEqual(await customEmojiService.populateEmoji(`${name}@${host}`, null), url);
			} finally {
				await emojisRepository.delete({ name, host });
			}
		});
	});
});
