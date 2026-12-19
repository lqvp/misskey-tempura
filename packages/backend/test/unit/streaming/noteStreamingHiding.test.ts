/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { describe, test, expect } from 'vitest';
import { NoteStreamingHidingService } from '@/server/api/stream/NoteStreamingHidingService.js';

const mkUser = (id: string, host: string | null = null) => ({ id, host, username: id, name: id, isBot: false });

const mkNote = (id: string, extra: Record<string, unknown> = {}) => ({
	id,
	userId: id + '-u',
	user: mkUser(id + '-u'),
	text: 'hello',
	visibility: 'public',
	reactions: {},
	reactionAndUserPairCache: ['u9/❤', 'u10/❤'],
	...extra,
});

const meta = (ugcVisibilityForVisitor: 'all' | 'local' | 'none', allowAnonymousLocalTimeline = true) => ({
	fetch: async () => ({ ugcVisibilityForVisitor, allowAnonymousLocalTimeline }),
});

const entity = (shouldHide = false) => ({
	shouldHideNote: async (n: any, meId: string | null) => shouldHide || (n.localOnly && meId == null),
	hideNote: (n: any) => {
		n.text = null;
		n.isHidden = true;
		n.deleteAt = undefined;
		n.deliveryTargets = undefined;
		n.hasDeliveryTargets = undefined;
	},
});

describe('NoteStreamingHidingService reaction cache gating', () => {
	test('anonymous: reactionAndUserPairCache is stripped from top note', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		const out = await svc.filter(mkNote('a') as any, null);
		expect(out).not.toBeNull();
		expect(out!.reactionAndUserPairCache).toBeUndefined();
	});

	test('anonymous: cache is stripped across the renote chain', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		const quote = mkNote('b', { renote: mkNote('a') });
		const out = await svc.filter(quote as any, null);
		expect(out!.reactionAndUserPairCache).toBeUndefined();
		expect(out!.renote!.reactionAndUserPairCache).toBeUndefined();
	});

	test('authenticated: cache is preserved', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		const out = await svc.filter(mkNote('a') as any, 'me');
		expect(out!.reactionAndUserPairCache).toEqual(['u9/❤', 'u10/❤']);
	});

	test('anonymous: delivery metadata is stripped across renotes and replies', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		const note = mkNote('quote', {
			deleteAt: '2026-01-01T00:00:00.000Z',
			deliveryTargets: { mode: 'include', hosts: ['allowed.example.com'] },
			hasDeliveryTargets: true,
			reply: mkNote('reply-target', {
				deleteAt: '2026-01-01T00:00:00.000Z',
				deliveryTargets: { mode: 'include', hosts: ['allowed.example.com'] },
				hasDeliveryTargets: true,
			}),
			renote: mkNote('renote-target', {
				deleteAt: '2026-01-01T00:00:00.000Z',
				deliveryTargets: { mode: 'include', hosts: ['allowed.example.com'] },
				hasDeliveryTargets: true,
			}),
		});

		const out = await svc.filter(note as any, null);

		expect(out!.deliveryTargets).toBeUndefined();
		expect(out!.deleteAt).toBeUndefined();
		expect(out!.reply!.deliveryTargets).toBeUndefined();
		expect(out!.reply!.deleteAt).toBeUndefined();
		expect(out!.renote!.deliveryTargets).toBeUndefined();
		expect(out!.renote!.deleteAt).toBeUndefined();
		expect(out!.hasDeliveryTargets).toBeUndefined();
		expect(out!.reply!.hasDeliveryTargets).toBeUndefined();
		expect(out!.renote!.hasDeliveryTargets).toBeUndefined();
	});

	test('authenticated: delivery restriction marker is preserved', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		const out = await svc.filter(mkNote('a', { hasDeliveryTargets: true }) as any, 'me');

		expect(out!.hasDeliveryTargets).toBe(true);
	});

	test('anonymous + ugcVisibilityForVisitor=none: note suppressed entirely', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('none') as any);
		const out = await svc.filter(mkNote('a') as any, null);
		expect(out).toBeNull();
	});

	test('anonymous + local gate: remote note suppressed, local note passes', async () => {
		const remote = mkNote('a');
		(remote as any).user = mkUser('a-u', 'remote.example');
		(remote as any).userHost = 'remote.example';
		const svc = new NoteStreamingHidingService(entity() as any, meta('local') as any);
		expect(await svc.filter(remote as any, null)).toBeNull();
		expect(await svc.filter(mkNote('a') as any, null)).not.toBeNull();
	});

	test('anonymous + local timeline gate off: local note suppressed and remote note passes', async () => {
		const remote = mkNote('remote');
		(remote as any).user = mkUser('remote-u', 'remote.example');
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		expect(await svc.filter(mkNote('local') as any, null)).toBeNull();
		expect(await svc.filter(remote as any, null)).not.toBeNull();
	});

	test('authenticated + local timeline gate off: local note passes', async () => {
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		expect(await svc.filter(mkNote('local') as any, 'me')).not.toBeNull();
	});

	test('anonymous + local timeline gate off: local renote target is hidden inside a remote quote', async () => {
		const local = mkNote('local');
		const quote = mkNote('quote', {
			text: 'quote text',
			renoteId: local.id,
			renote: local,
			user: mkUser('quote-u', 'remote.example'),
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		const out = await svc.filter(quote as any, null);
		expect(out).not.toBeNull();
		expect(out!.text).toBe('quote text');
		expect(out!.renote!.text).toBeNull();
	});

	test('anonymous + local timeline gate off: remote pure renote of a local note is suppressed', async () => {
		const local = mkNote('local');
		const boost = mkNote('boost', {
			text: null,
			cw: null,
			renoteId: local.id,
			renote: local,
			user: mkUser('boost-u', 'remote.example'),
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		expect(await svc.filter(boost as any, null)).toBeNull();
	});

	test('anonymous + local timeline gate off: local reply target is hidden inside a remote reply', async () => {
		const local = mkNote('local');
		const reply = mkNote('reply', {
			replyId: local.id,
			reply: local,
			user: mkUser('reply-u', 'remote.example'),
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		const out = await svc.filter(reply as any, null);
		expect(out).not.toBeNull();
		expect(out!.reply!.text).toBeNull();
	});

	test('anonymous: local-only pure renote is suppressed even when its target is public', async () => {
		const target = mkNote('target', { user: mkUser('target-u', 'remote.example') });
		const boost = mkNote('boost', {
			text: null,
			cw: null,
			localOnly: true,
			renoteId: target.id,
			renote: target,
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all') as any);
		expect(await svc.filter(boost as any, null)).toBeNull();
	});

	test('anonymous + local timeline gate off: pure renote of a remote quote is delivered with only the local target hidden', async () => {
		const local = mkNote('local');
		const quote = mkNote('quote', {
			text: 'quote text',
			renoteId: local.id,
			renote: local,
			user: mkUser('quote-u', 'remote.example'),
		});
		const boost = mkNote('boost', {
			text: null,
			cw: null,
			renoteId: quote.id,
			renote: quote,
			user: mkUser('boost-u', 'remote.example'),
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		const out = await svc.filter(boost as any, null);
		expect(out).not.toBeNull();
		expect(out!.renote!.text).toBe('quote text');
		expect(out!.renote!.renote!.text).toBeNull();
	});

	test('anonymous + local timeline gate off: quote of a hidden local pure renote is delivered with the inner renote hidden', async () => {
		const localTarget = mkNote('local-target');
		const localBoost = mkNote('local-boost', {
			text: null,
			cw: null,
			renoteId: localTarget.id,
			renote: localTarget,
		});
		const quote = mkNote('quote', {
			text: 'quote text',
			renoteId: localBoost.id,
			renote: localBoost,
			user: mkUser('quote-u', 'remote.example'),
		});
		const svc = new NoteStreamingHidingService(entity() as any, meta('all', false) as any);
		const out = await svc.filter(quote as any, null);
		expect(out).not.toBeNull();
		expect(out!.text).toBe('quote text');
		expect(out!.renote!.text).toBeNull();
		expect(out!.renote!.isHidden).toBe(true);
		expect(out!.renote!.renote!.text).toBeNull();
	});

	test('anonymous + hidden note: hideNote path still strips cache', async () => {
		const svc = new NoteStreamingHidingService(entity(true) as any, meta('all') as any);
		const out = await svc.filter(mkNote('a') as any, null);
		expect(out).not.toBeNull();
		expect(out!.text).toBeNull();
		expect(out!.reactionAndUserPairCache).toBeUndefined();
	});

	test('authenticated + hidden note: hideNote path keeps cache', async () => {
		const svc = new NoteStreamingHidingService(entity(true) as any, meta('all') as any);
		const out = await svc.filter(mkNote('a') as any, 'me');
		expect(out!.text).toBeNull();
		expect(out!.reactionAndUserPairCache).toEqual(['u9/❤', 'u10/❤']);
	});
});
