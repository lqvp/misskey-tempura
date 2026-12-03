/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, unref } from 'vue';
import type { ComputedRef, MaybeRef, Ref } from 'vue';
import type { DeleteScheduleEditorModelValue } from '@/components/MkDeleteScheduleEditor.vue';
import type { DeliveryTargetEditorModelValue } from '@/components/MkDeliveryTargetEditor.vue';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { PostFormFooterActionRegistry } from '@/types/post-form.js';
import { normalizePostFormActions } from '@/utility/post-form.js';
import type { PostFormActionKey } from '@/utility/post-form.js';

export type PostFormPluginAction = {
	title: string;
	handler: <T>(form: T, update: (key: unknown, value: unknown) => void) => void;
};

export type PostFormFooterActionHandlers = {
	attachFileUpload: (ev: MouseEvent) => void;
	attachFileFromDrive: () => void;
	togglePoll: () => void;
	toggleScheduledNoteDelete: () => void;
	toggleCw: () => void;
	insertMention: () => void;
	toggleHashtags: () => void;
	showPluginActions: (ev: MouseEvent) => void;
	insertMfmFunction: (ev: MouseEvent) => void;
	clearPost: () => void;
	transformTextWithLlm: () => void;
	openDeliveryTargetsDialog: () => void;
};

export function usePostFormFooterActions(options: {
	poll: Ref<PollEditorModelValue | null>;
	scheduledNoteDelete: Ref<DeleteScheduleEditorModelValue | null>;
	useCw: Ref<boolean>;
	withHashtags: Ref<boolean>;
	showAddMfmFunction: Ref<boolean>;
	deliveryTargets: Ref<DeliveryTargetEditorModelValue | null>;
	configuredActions: Ref<string[]>;
	pluginActions: readonly PostFormPluginAction[];
	canUseLlm: MaybeRef<boolean>;
	handlers: PostFormFooterActionHandlers;
}): {
	actions: ComputedRef<PostFormActionKey[]>;
	registry: PostFormFooterActionRegistry;
} {
	const actions = computed(() => normalizePostFormActions(options.configuredActions.value));

	const registry: PostFormFooterActionRegistry = {
		attachFileUpload: {
			action: options.handlers.attachFileUpload,
		},
		attachFileFromDrive: {
			action: options.handlers.attachFileFromDrive,
		},
		poll: {
			active: computed(() => options.poll.value != null),
			action: options.handlers.togglePoll,
		},
		scheduledNoteDelete: {
			active: computed(() => options.scheduledNoteDelete.value != null),
			action: options.handlers.toggleScheduledNoteDelete,
		},
		useCw: {
			active: options.useCw,
			action: options.handlers.toggleCw,
		},
		mention: {
			action: options.handlers.insertMention,
		},
		hashtags: {
			active: options.withHashtags,
			action: options.handlers.toggleHashtags,
		},
		plugins: {
			hide: options.pluginActions.length === 0,
			action: options.handlers.showPluginActions,
		},
		addMfmFunction: {
			hide: computed(() => !options.showAddMfmFunction.value),
			action: options.handlers.insertMfmFunction,
		},
		clearPost: {
			action: options.handlers.clearPost,
		},
		notesTransformation: {
			hide: computed(() => !unref(options.canUseLlm)),
			action: options.handlers.transformTextWithLlm,
		},
		deliveryTargets: {
			active: computed(() => options.deliveryTargets.value != null),
			action: options.handlers.openDeliveryTargetsDialog,
		},
	};

	return {
		actions,
		registry,
	};
}
