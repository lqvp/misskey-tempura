/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test } from 'vitest';
import { mock } from 'vitest-mock-extended';
import ChannelsUpdate from '@/server/api/endpoints/channels/update.js';
import type { ChannelsRepository, DriveFilesRepository, MiChannel } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import type { RoleService } from '@/core/RoleService.js';

describe('channels/update pinned notes', () => {
	const channelId = 'channel1';
	const owner = mock<MiLocalUser>({ id: 'owner1' });
	const pinIds = Array.from({ length: 50 }, (_, i) => `note${i}`);
	const legacyOverlimitPinIds = [...pinIds, 'extra'];

	let channels: ReturnType<typeof mock<ChannelsRepository>>;
	let endpoint: ChannelsUpdate;

	beforeEach(() => {
		channels = mock<ChannelsRepository>();
		channels.findOneBy.mockResolvedValue(mock<MiChannel>({ id: channelId, userId: owner.id, pinnedNoteIds: legacyOverlimitPinIds }));
		const roles = mock<RoleService>();
		roles.isModerator.mockResolvedValue(false);
		endpoint = new ChannelsUpdate(channels, mock<DriveFilesRepository>(), mock<ChannelEntityService>(), roles);
	});

	test('accepts a list at the limit without changing its order', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: pinIds }, owner, null);

		expect(channels.update).toHaveBeenCalledWith(channelId, { pinnedNoteIds: pinIds });
	});

	test('rejects adding a pin to a legacy overlimit channel', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: [...legacyOverlimitPinIds, 'extra2'] }, owner, null))
			.rejects.toMatchObject({ code: 'TOO_MANY_PINNED_NOTES' });
		expect(channels.update).not.toHaveBeenCalled();
	});

	test('allows pure removal from a legacy overlimit channel', async () => {
		const reducedPinIds = legacyOverlimitPinIds.slice(1);

		await endpoint.exec({ channelId, pinnedNoteIds: reducedPinIds }, owner, null);

		expect(channels.update).toHaveBeenCalledWith(channelId, { pinnedNoteIds: reducedPinIds });
	});

	test('rejects duplicate pins before saving them', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: ['note1', 'note1'] }, owner, null))
			.rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(channels.update).not.toHaveBeenCalled();
	});

	test('allows the owner to clear all pins', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: [] }, owner, null);

		expect(channels.update).toHaveBeenCalledWith(channelId, { pinnedNoteIds: [] });
	});
});
