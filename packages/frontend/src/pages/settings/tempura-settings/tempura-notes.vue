<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker markerId="tempura-settings-notes" :inlining="['tempura-settings-root']" path="/settings/tempura-settings" :keywords="['notes', 'posts', 'content', 'display']">
	<MkFolder>
		<template #icon><i class="ti ti-pencil"></i></template>
		<template #label><SearchLabel>{{ i18n.ts.displayOfNote }}</SearchLabel></template>
		<div class="_gaps_m">
			<MkNote :note="noteMock" :mock="true"/>
			<div class="_gaps_m">
				<FormSection first>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.notesFooterActions }}</SearchLabel></template>
					<div class="_gaps_m">
						<MkPreferenceContainer k="noteFooterActions">
							<MkContainer :showHeader="false">
								<MkDraggable
									v-model="footerItems"
									direction="horizontal"
									:class="$style.footerItems"
								>
									<template #default="{ item }">
										<button v-tooltip="getFooterItemTitle(item.type)" class="_button" :class="[$style.footerItem, { [$style.footerItemHidden]: isHiddenFooterItem(item.type) }]" @click="removeFooterItem(item.type, $event)">
											<i class="ti ti-fw" :class="[$style.footerItemIcon, noteFooterItemDef[item.type].icon]"></i>
										</button>
									</template>
								</MkDraggable>
							</MkContainer>
						</MkPreferenceContainer>

						<div class="_buttons">
							<MkButton @click="addFooterItem"><i class="ti ti-plus"></i>{{ i18n.ts.addItem }}</MkButton>
							<MkButton danger @click="resetNoteFooter"><i class="ti ti-reload"></i> {{ i18n.ts.default }}</MkButton>
							<MkButton primary class="save" @click="saveNoteFooter"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
						</div>
						<div :class="$style.footerItemsDescription"><SearchLabel>{{ i18n.ts._tempuraSettings.notesFooterActionsDescription }}</SearchLabel></div>

						<SearchMarker :keywords="['direct', 'renote', 'quote']">
							<MkPreferenceContainer k="directRenote">
								<MkSwitch v-model="directRenote">
									<template #label>
										<SearchLabel>{{ i18n.ts.directRenote }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.directRenoteDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>
					</div>
				</FormSection>

				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.notesConfirm }}</SearchLabel></template>
					<div class="_gaps_m">
						<SearchMarker :keywords="['reaction', 'users', 'hide']">
							<MkPreferenceContainer k="hideReactionUsers">
								<MkSwitch v-model="hideReactionUsers">
									<template #label>
										<SearchLabel>{{ i18n.ts.hideReactionUsers }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.hideReactionUsersDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['reaction', 'confirm']">
							<MkPreferenceContainer k="enableReactionConfirm">
								<MkSwitch v-model="enableReactionConfirm">
									<template #label>
										<SearchLabel>{{ i18n.ts.enableReactionConfirm }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.enableReactionConfirmDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['like', 'confirm']">
							<MkPreferenceContainer k="enableLikeConfirm">
								<MkSwitch v-model="enableLikeConfirm">
									<template #label>
										<SearchLabel>{{ i18n.ts.enableLikeConfirm }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.enableLikeConfirmDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>
					</div>
				</FormSection>

				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.notesTicker }}</SearchLabel></template>
					<div class="_gaps_m">
						<SearchMarker :keywords="['instance', 'ticker', 'software', 'name']">
							<MkPreferenceContainer k="showInstanceTickerSoftwareName">
								<MkSwitch v-model="showInstanceTickerSoftwareName">
									<template #label>
										<SearchLabel>{{ i18n.ts.showInstanceTickerSoftwareName }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.showInstanceTickerSoftwareNameDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['instance', 'ticker', 'version']">
							<MkPreferenceContainer k="showInstanceTickerVersion">
								<MkSwitch v-model="showInstanceTickerVersion">
									<template #label>
										<SearchLabel>{{ i18n.ts.showInstanceTickerVersion }}</SearchLabel>
									</template>
									<template #caption>{{ i18n.ts.showInstanceTickerVersionDescription }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>
					</div>
				</FormSection>

				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.notesReaction }}</SearchLabel></template>
					<div class="_gaps_m">
						<SearchMarker :keywords="['note', 'nyaize', 'disable']">
							<MkPreferenceContainer k="disableNoteNyaize">
								<MkSwitch v-model="disableNoteNyaize">
									<template #label>
										<SearchLabel>{{ i18n.ts.disableNoteNyaize }}</SearchLabel>
									</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['reaction', 'count', 'hide']">
							<MkPreferenceContainer k="hideReactionCount">
								<MkSelect v-model="hideReactionCount" :items="hideReactionCountItems">
									<template #label><SearchLabel>{{ i18n.ts.hideReactionCount }}</SearchLabel></template>
								</MkSelect>
							</MkPreferenceContainer>
						</SearchMarker>

						<MkFolder>
							<template #label><SearchLabel>{{ i18n.ts.like }}</SearchLabel></template>
							<div class="_gaps_m">
								<SearchMarker :keywords="['like', 'button', 'show']">
									<MkPreferenceContainer k="showLikeButton">
										<MkSwitch v-model="showLikeButton"><SearchLabel>{{ i18n.ts.showLikeButton }}</SearchLabel></MkSwitch>
									</MkPreferenceContainer>
								</SearchMarker>

								<SearchMarker :keywords="['reaction', 'select']">
									<MkPreferenceContainer k="selectReaction">
										<FromSlot v-model="selectReaction">
											<template #label><SearchLabel>{{ i18n.ts.selectReaction }}</SearchLabel></template>
											<MkCustomEmoji v-if="selectReaction && selectReaction.startsWith(':')" style="max-height: 3em; font-size: 1.1em;" :useOriginalSize="false" :name="selectReaction" :normal="true" :noStyle="true"/>
											<MkEmoji v-else-if="selectReaction && !selectReaction.startsWith(':')" :emoji="selectReaction" style="max-height: 3em; font-size: 1.1em;" :normal="true" :noStyle="true"/>
											<span v-else>{{ i18n.ts.notSet }}</span>
											<div class="_buttons" style="padding-top: 8px;">
												<MkButton rounded :small="true" inline @click="chooseNewReaction"><i class="ti ti-mood-happy"></i> {{ i18n.ts.chooseEmoji }}</MkButton>
												<MkButton rounded :small="true" inline @click="resetReaction"><i class="ti ti-reload"></i> {{ i18n.ts.reset }}</MkButton>
											</div>
										</FromSlot>
									</MkPreferenceContainer>
								</SearchMarker>
							</div>
						</MkFolder>
					</div>
				</FormSection>
			</div>
		</div>
	</MkFolder>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkSwitch from '@/components/MkSwitch.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkButton from '@/components/MkButton.vue';
import FormSection from '@/components/form/section.vue';
import FromSlot from '@/components/form/slot.vue';
import MkCustomEmoji from '@/components/global/MkCustomEmoji.vue';
import MkEmoji from '@/components/global/MkEmoji.vue';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import MkNote from '@/components/MkNote.vue';
import MkPreferenceContainer from '@/components/MkPreferenceContainer.vue';
import SearchLabel from '@/components/global/SearchLabel.vue';
import MkContainer from '@/components/MkContainer.vue';
import MkDraggable from '@/components/MkDraggable.vue';
import { PREF_DEF } from '@/preferences/def.js';
import { getConfigurableNoteFooterActions, normalizeNoteFooterActions, noteFooterItemDef } from '@/utility/note-footer.js';
import type { NoteFooterActionKey } from '@/utility/note-footer.js';

const hideReactionUsers = prefer.model('hideReactionUsers');
const hideReactionCount = prefer.model('hideReactionCount');
const directRenote = prefer.model('directRenote');
const disableNoteNyaize = prefer.model('disableNoteNyaize');
const selectReaction = prefer.model('selectReaction');
const showLikeButton = prefer.model('showLikeButton');
const enableReactionConfirm = prefer.model('enableReactionConfirm');
const enableLikeConfirm = prefer.model('enableLikeConfirm');
const showInstanceTickerSoftwareName = prefer.model('showInstanceTickerSoftwareName');
const showInstanceTickerVersion = prefer.model('showInstanceTickerVersion');

function createFooterItems(actions: readonly string[], showClipButtonInNoteFooter: boolean): { id: string; type: NoteFooterActionKey }[] {
	return getConfigurableNoteFooterActions(actions, showClipButtonInNoteFooter).map(x => ({
		id: Math.random().toString(),
		type: x,
	}));
}

const footerItems = ref(createFooterItems(prefer.s.noteFooterActions, prefer.s.showClipButtonInNoteFooter));

watch([prefer.r.noteFooterActions, prefer.r.showClipButtonInNoteFooter], ([actions, showClipButtonInNoteFooter]) => {
	footerItems.value = createFooterItems(actions, showClipButtonInNoteFooter);
});

function isHiddenFooterItem(type: NoteFooterActionKey): boolean {
	return type === 'clip' && !prefer.r.showClipButtonInNoteFooter.value;
}

function getFooterItemTitle(type: NoteFooterActionKey): string {
	const title = noteFooterItemDef[type].title;
	if (!isHiddenFooterItem(type)) return title;
	return `${title} (${i18n.ts._tempuraSettings.noteFooterClipHidden})`;
}

async function addFooterItem() {
	const currentItems = footerItems.value.map(x => x.type);
	const availableItems = (Object.keys(noteFooterItemDef) as NoteFooterActionKey[]).filter(k => !currentItems.includes(k));
	const { canceled, result: item } = await os.select({
		title: i18n.ts.addItem,
		items: availableItems.map(k => ({
			value: k,
			label: noteFooterItemDef[k].title,
			text: noteFooterItemDef[k].title,
		})),
	});
	if (canceled || item == null) return;
	footerItems.value = [...footerItems.value, {
		id: Math.random().toString(),
		type: item as NoteFooterActionKey,
	}];
}

function removeFooterItem(type: NoteFooterActionKey, ev: MouseEvent) {
	const item = noteFooterItemDef[type];
	os.popupMenu([{
		type: 'label',
		text: item.title,
	}, {
		text: i18n.ts.remove,
		action: async () => {
			if (type === 'menu') {
				const result = await os.confirm({
					type: 'warning',
					text: i18n.ts._tempuraSettings.noteFooterMenuRemoveConfirm,
				});
				if (result.canceled) return;
			}
			footerItems.value = footerItems.value.filter(x => x.type !== type);
		},
	}], getHTMLElement(ev));
}

function saveNoteFooter() {
	const before = getConfigurableNoteFooterActions(prefer.s.noteFooterActions, prefer.s.showClipButtonInNoteFooter);
	const normalized = normalizeNoteFooterActions(footerItems.value.map(x => x.type));
	prefer.commit('noteFooterActions', normalized);
	if (!before.includes('clip') && normalized.includes('clip')) {
		prefer.commit('showClipButtonInNoteFooter', true);
	} else if (before.includes('clip') && !normalized.includes('clip')) {
		prefer.commit('showClipButtonInNoteFooter', false);
	}
}

async function resetNoteFooter() {
	const result = await os.confirm({
		type: 'warning',
		text: i18n.ts.resetAreYouSure,
	});
	if (result.canceled) return;

	footerItems.value = PREF_DEF.noteFooterActions.default.map(x => ({
		id: Math.random().toString(),
		type: x as NoteFooterActionKey,
	}));
	saveNoteFooter();
}

const hideReactionCountItems = computed(() => [
	{ value: 'none', label: i18n.ts._hideReactionCount.none },
	{ value: 'self', label: i18n.ts._hideReactionCount.self },
	{ value: 'others', label: i18n.ts._hideReactionCount.others },
	{ value: 'all', label: i18n.ts._hideReactionCount.all },
]);

function chooseNewReaction(ev: MouseEvent) {
	os.pickEmoji(getHTMLElement(ev), {
		showPinned: false,
	}).then(async (emoji) => {
		prefer.commit('selectReaction', emoji as string);
	});
}

function resetReaction() {
	prefer.commit('selectReaction', '');
}

function getHTMLElement(ev: MouseEvent): HTMLElement {
	const target = ev.currentTarget ?? ev.target;
	return target as HTMLElement;
}

const noteMock: Misskey.entities.Note = {
	id: '0000000000',
	createdAt: '2019-04-14T17:30:49.181Z',
	userId: '0000000001',
	user: {
		id: '0000000001',
		name: '藍',
		username: 'ai',
		host: 'example.ai',
		approved: true,
		avatarDecorations: [],
		avatarUrl: '/client-assets/tutorial/ai.webp',
		avatarBlurhash: 'eiKmhHIByXxZ~qWXs:-pR*NbR*s:xuRjoL-oR*WCt6WWf6WVf6oeWB',
		isBot: false,
		isCat: true,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		instance: {
			faviconUrl: 'favicon.ico',
			iconUrl: 'favicon.ico',
			name: 'example.ai',
			softwareName: 'Misskey',
			softwareVersion: '2025.1.0',
			themeColor: '#000000',
		},
	},
	text: 'テストメッセージです！な！',
	cw: null,
	visibility: 'public',
	localOnly: false,
	reactionAcceptance: null,
	renoteCount: 0,
	repliesCount: 1,
	reactionCount: 0,
	reactions: { '❤': 1 },
	reactionEmojis: {},
	fileIds: [],
	files: [],
	replyId: null,
	renoteId: null,
	dontShowOnLtl: false,
	deliveryTargets: undefined,
};
</script>

<style lang="scss" module>
.footerItems {
	padding: 8px;
	flex: 1;
	display: grid;
	grid-auto-flow: row;
	grid-template-columns: repeat(auto-fill, minmax(42px, 1fr));
	grid-auto-rows: 40px;
}

.footerItem {
	display: inline-block;
	padding: 0;
	margin: 0;
	font-size: 1em;
	width: auto;
	height: 100%;
	border-radius: 6px;

	&:hover {
		background: var(--X5);
	}
}

.footerItemHidden {
	opacity: 0.45;
}

.footerItemsDescription {
	font-size: 0.85em;
	padding: 0 0 8px 0;
	user-select: none;
}
</style>
