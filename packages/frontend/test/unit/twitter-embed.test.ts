/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, type RenderResult } from '@testing-library/vue';
import * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkTwitterEmbed from '@/components/MkTwitterEmbed.vue';
import MkMediaImage from '@/components/MkMediaImage.vue';
import MkMediaVideo from '@/components/MkMediaVideo.vue';
import { preferState } from '../setup.unit.js';

vi.mock('@/components/MkMediaList.vue', () => ({
	default: {
		props: ['mediaList', 'referrerpolicy'],
		template: '<div class="mk-media-list-mock" :data-media-list="encodeURIComponent(JSON.stringify(mediaList))" :data-referrerpolicy="referrerpolicy"></div>',
	},
}));

// FxTwitter API の実レスポンス構造に沿ったフィクスチャ
const fixture = {
	code: 200,
	tweet: {
		id: '1000000000000000001',
		id_str: '1000000000000000001',
		url: 'https://x.com/sampleuser/status/1000000000000000001',
		text: 'sample text',
		created_at: 'Fri Oct 30 12:00:00 +0000 2026',
		created_timestamp: 1761825600,
		replying_to: 'replyuser',
		replying_to_status: '999999999999999999',
		author: {
			name: 'Sample User',
			screen_name: 'sampleuser',
			avatar_url: 'https://pbs.twimg.com/profile_images/1/avatar_normal.jpg',
		},
		media: {
			all: [
				{
					type: 'photo',
					url: 'https://pbs.twimg.com/media/AAAA.jpg',
					width: 800,
					height: 600,
					altText: 'sample alt text',
				},
				{
					type: 'video',
					url: 'https://video.twimg.com/amplify_video/1/vid/640x360/BBBB.mp4?tag=1',
					thumbnail_url: 'https://pbs.twimg.com/amplify_video_thumb/1/img/CCCC.jpg',
					width: 640,
					height: 360,
					formats: [
						{
							url: 'https://video.twimg.com/amplify_video/1/pl/AAAA.m3u8?tag=1',
							container: 'm3u8',
						},
						{
							url: 'https://video.twimg.com/amplify_video/1/vid/320x180/BBBB-low.mp4?tag=1',
							bitrate: 256000,
							container: 'mp4',
						},
						{
							url: 'https://video.twimg.com/amplify_video/1/vid/640x360/BBBB-high.mp4?tag=1',
							bitrate: 832000,
							container: 'mp4',
						},
						{
							url: 'https://video.twimg.com/amplify_video/1/vid/1280x720/BBBB-hevc.mp4?tag=1',
							bitrate: 2176000,
							container: 'mp4',
							codec: 'hevc',
						},
					],
				},
			],
		},
	},
};

describe('MkTwitterEmbed', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	const renderEmbed = async (): Promise<RenderResult> => {
		preferState.defaultFxTwitterEmbedProvider = 'fxtwitter.com';
		const originalFetch = window.fetch.bind(window);
		vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
			const url = new URL(input instanceof Request ? input.url : input, window.location.href);
			if (url.hostname !== 'api.fxtwitter.com') return originalFetch(input, init);
			return Response.json(fixture);
		});
		const result = render(MkTwitterEmbed, {
			props: { tweetId: '1000000000000000001', screenName: 'sampleuser' },
			global: { directives, components },
		});
		await waitFor(() => {
			expect(result.queryByText('sample text')).not.toBeNull();
		});
		return result;
	};

	test('アバター画像は Referer を送らず直接 twimg から読み込む', async () => {
		const result = await renderEmbed();
		const avatar = result.container.querySelector<HTMLImageElement>('img[src="https://pbs.twimg.com/profile_images/1/avatar_normal.jpg"]');
		expect(avatar).not.toBeNull();
		expect(avatar!.getAttribute('referrerpolicy')).toBe('no-referrer');
	});

	const renderedMediaList = (result: RenderResult): Misskey.entities.DriveFile[] => {
		const element = result.container.querySelector<HTMLElement>('.mk-media-list-mock');
		expect(element).not.toBeNull();
		expect(element!.dataset.referrerpolicy).toBe('no-referrer');
		return JSON.parse(decodeURIComponent(element!.dataset.mediaList!));
	};

	test('メディアはMkMediaListへDriveFileとして渡し、動画URLは同一オリジンのTwitterメディアプロキシ経由にする', async () => {
		const result = await renderEmbed();
		const mediaList = renderedMediaList(result);

		expect(mediaList).toHaveLength(2);
		expect(mediaList[0]).toMatchObject({
			type: 'image/jpeg',
			url: 'https://pbs.twimg.com/media/AAAA.jpg',
			thumbnailUrl: 'https://pbs.twimg.com/media/AAAA.jpg',
			comment: 'sample alt text',
			properties: { width: 800, height: 600 },
		});
		expect(mediaList[1]).toMatchObject({
			type: 'video/mp4',
			url: `/twitter-media?url=${encodeURIComponent('https://video.twimg.com/amplify_video/1/vid/640x360/BBBB-high.mp4?tag=1')}`,
			thumbnailUrl: 'https://pbs.twimg.com/amplify_video_thumb/1/img/CCCC.jpg',
			properties: { width: 640, height: 360 },
		});
		expect(mediaList[0].id).not.toBe(mediaList[1].id);
	});

	test('メディアのaltTextはDriveFileのcommentとしてMkMediaListへ渡される', async () => {
		const result = await renderEmbed();
		expect(renderedMediaList(result)[0].comment).toBe('sample alt text');
	});

	test('返信ツイートでは返信先へのリンクが表示される', async () => {
		const result = await renderEmbed();
		const link = result.container.querySelector<HTMLAnchorElement>('a[href="https://twitter.com/replyuser/status/999999999999999999"]');
		expect(link).not.toBeNull();
		expect(link!.textContent).toContain('@replyuser');
	});
});

describe('MkMediaImage referrerpolicy', () => {
	const renderMediaImage = (props: Record<string, unknown>): RenderResult => {
		return render(MkMediaImage, {
			props: {
				image: {
					id: 'xxxxxxxx',
					createdAt: (new Date()).toJSON(),
					isSensitive: false,
					name: 'example.png',
					thumbnailUrl: 'https://pbs.twimg.com/media/AAAA.jpg',
					url: 'https://pbs.twimg.com/media/AAAA.jpg',
					type: 'image/jpeg',
					size: 1,
					md5: '15eca7fba0480996e2245f5185bf39f2',
					blurhash: null,
					comment: null,
					properties: {},
				} as Misskey.entities.DriveFile,
				...props,
			},
			global: { directives, components },
		});
	};

	afterEach(() => {
		cleanup();
	});

	test('referrerpolicy 指定時は img 要素に属性が出る', async () => {
		const result = renderMediaImage({ referrerpolicy: 'no-referrer', controls: false });
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBe('no-referrer');
		});
	});

	test('referrerpolicy 未指定時は img 要素に属性が出ない (他呼び出しの既存挙動を維持)', async () => {
		const result = renderMediaImage({ controls: false });
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBeNull();
		});
	});
});

describe('MkMediaVideo referrerpolicy', () => {
	// サムネイルがあると <video> は描画されないため、再生本体の検証用に差し替える
	const withoutThumbnail: Misskey.entities.DriveFile = {
		id: 'xxxxxxxx',
		createdAt: (new Date()).toJSON(),
		isSensitive: false,
		name: 'example.mp4',
		thumbnailUrl: null,
		url: 'https://video.twimg.com/amplify_video/1/vid/640x360/BBBB.mp4?tag=1',
		type: 'video/mp4',
		size: 1,
		md5: '15eca7fba0480996e2245f5185bf39f2',
		blurhash: null,
		comment: null,
		properties: {},
	} as Misskey.entities.DriveFile;

	const renderMediaVideo = (props: Record<string, unknown>): RenderResult => {
		return render(MkMediaVideo, {
			props: {
				video: {
					id: 'xxxxxxxx',
					createdAt: (new Date()).toJSON(),
					isSensitive: false,
					name: 'example.mp4',
					thumbnailUrl: 'https://pbs.twimg.com/amplify_video_thumb/1/img/CCCC.jpg',
					url: 'https://video.twimg.com/amplify_video/1/vid/640x360/BBBB.mp4?tag=1',
					type: 'video/mp4',
					size: 1,
					md5: '15eca7fba0480996e2245f5185bf39f2',
					blurhash: null,
					comment: null,
					properties: {},
				} as Misskey.entities.DriveFile,
				...props,
			},
			global: { directives, components },
		});
	};

	afterEach(() => {
		cleanup();
	});

	test('referrerpolicy 指定時はサムネイル img 要素に属性が出る', async () => {
		const result = renderMediaVideo({ referrerpolicy: 'no-referrer' });
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBe('no-referrer');
		});
	});

	test('referrerpolicy 未指定時はサムネイル img 要素に属性が出ない (他呼び出しの既存挙動を維持)', async () => {
		const result = renderMediaVideo({});
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBeNull();
		});
	});

	// サムネイルが無い動画は <video><source> が再生本体になるため、
	// ここにも no-referrer が伝播しないと twimg から再生できない
	test.each([
		{ referrerpolicy: 'no-referrer', expected: 'no-referrer' },
		{ referrerpolicy: undefined, expected: null },
	])('referrerpolicy=$referrerpolicy は再生本体の video/source 要素に伝播する', async ({ referrerpolicy, expected }) => {
		const result = renderMediaVideo({ video: withoutThumbnail, referrerpolicy });
		await waitFor(() => {
			expect(result.container.querySelector('video')).not.toBeNull();
		});
		const video = result.container.querySelector('video')!;
		const source = result.container.querySelector('source')!;
		expect(video.getAttribute('referrerpolicy')).toBe(expected);
		expect(source.getAttribute('referrerpolicy')).toBe(expected);
	});
});

describe('MkMediaList referrerpolicy (実コンポーネント結合)', () => {
	const renderMediaList = async (props: Record<string, unknown>): Promise<RenderResult> => {
		// このファイルではMkTwitterEmbed検証用にMkMediaListをモックしているため、実体を取り出す
		const { default: RealMkMediaList } = await vi.importActual<typeof import('@/components/MkMediaList.vue')>('@/components/MkMediaList.vue');
		return render(RealMkMediaList, {
			props: {
				mediaList: [{
					id: 'xxxxxxxx',
					createdAt: (new Date()).toJSON(),
					isSensitive: false,
					name: 'example.png',
					thumbnailUrl: 'https://pbs.twimg.com/media/AAAA.jpg',
					url: 'https://pbs.twimg.com/media/AAAA.jpg',
					type: 'image/jpeg',
					size: 1,
					md5: '15eca7fba0480996e2245f5185bf39f2',
					blurhash: null,
					comment: null,
					properties: {},
				} as Misskey.entities.DriveFile],
				...props,
			},
			global: { directives, components },
		});
	};

	afterEach(() => {
		cleanup();
		delete preferState.imageNewTab;
		vi.restoreAllMocks();
	});

	test('referrerpolicy 指定がimg要素まで届く', async () => {
		const result = await renderMediaList({ referrerpolicy: 'no-referrer' });
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBe('no-referrer');
		});
	});

	test('referrerpolicy 未指定時はimg要素に属性が出ない', async () => {
		const result = await renderMediaList({});
		await waitFor(() => {
			const img = result.container.querySelector('img');
			expect(img).not.toBeNull();
			expect(img!.getAttribute('referrerpolicy')).toBeNull();
		});
	});

	test.each([
		{ referrerpolicy: 'no-referrer', features: ['noreferrer'] },
		// 外部メディアプロキシが画像の代わりにページを返しても元のタブを操作されないように noopener を付ける
		{ referrerpolicy: undefined, features: ['noopener'] },
	])('新規タブを開く際に referrerpolicy=$referrerpolicy を反映する', async ({ referrerpolicy, features }) => {
		preferState.imageNewTab = true;
		const open = vi.spyOn(window, 'open').mockImplementation(() => null);
		const result = await renderMediaList({ referrerpolicy });
		const img = await waitFor(() => {
			const element = result.container.querySelector('img');
			expect(element).not.toBeNull();
			return element!;
		});
		await fireEvent.click(img);
		expect(open).toHaveBeenCalledExactlyOnceWith('https://pbs.twimg.com/media/AAAA.jpg', '_blank', ...features);
	});
});
