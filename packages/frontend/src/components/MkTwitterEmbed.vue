<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="fetching" :class="$style.loading">
	<MkEllipsis/>
</div>
<div v-else-if="error" :class="$style.error">
	<i class="ti ti-alert-triangle" :class="$style.errorIcon"></i>
	<p>{{ i18n.ts.failedToLoadTweet }}</p>
	<p :class="$style.errorMessage">{{ String(error) }}</p>
</div>
<article v-else-if="tweetData" :class="$style.tweetContainer">
	<header :class="$style.header">
		<a :href="`https://twitter.com/${tweetData.author.screen_name}`" target="_blank" rel="noopener noreferrer" :class="$style.avatarLink">
			<img :src="tweetData.author.avatar_url" referrerpolicy="no-referrer" :alt="`${tweetData.author.name}'s avatar`" :class="$style.avatar"/>
		</a>
		<div :class="$style.authorInfo">
			<a :href="`https://twitter.com/${tweetData.author.screen_name}`" target="_blank" rel="noopener noreferrer" :class="$style.authorNameLink">
				<span :class="$style.authorName">{{ tweetData.author.name }}</span>
				<i v-if="tweetData.author.verification?.verified" class="ti ti-rosette-discount-check-filled" :class="$style.verifiedIcon"></i>
			</a>
			<span :class="$style.authorScreenName">@{{ tweetData.author.screen_name }}</span>
		</div>
		<a :href="tweetData.url" target="_blank" rel="noopener noreferrer" :class="$style.openLink" :title="i18n.ts.openInNewTab">
			<i class="ti ti-brand-x"></i>
		</a>
	</header>

	<a v-if="tweetData.replying_to" :href="tweetData.replying_to_status ? `https://twitter.com/${tweetData.replying_to}/status/${tweetData.replying_to_status}` : `https://twitter.com/${tweetData.replying_to}`" target="_blank" rel="noopener noreferrer" :class="$style.replyingTo">
		<i class="ti ti-arrow-back-up"></i> @{{ tweetData.replying_to }}
	</a>

	<Mfm v-if="mfmTweetText" :text="mfmTweetText" :class="$style.body"/>

	<div v-if="mediaItems.length > 0" :class="$style.mediaWrapper">
		<button v-if="shouldHideMedia(tweetData) && !mediaRevealed" type="button" :class="$style.sensitiveCover" @click="mediaRevealed = true">
			<span>
				<b><i class="ti ti-eye-exclamation"></i> {{ mediaCoverLabel(tweetData, mediaItems) }}</b>
				<small>{{ i18n.ts.clickToShow }}</small>
			</span>
		</button>
		<div v-else :class="[$style.mediaGrid, $style[`count${Math.min(mediaItems.length, 4)}`]]">
			<template v-for="media in mediaItems" :key="media.id ?? media.url">
				<a
					v-if="media.type === 'photo'"
					:href="media.url"
					target="_blank"
					rel="noopener noreferrer"
					:class="$style.mediaItem"
					:style="mediaItems.length === 1 ? singleMediaStyle(media) : undefined"
				>
					<img
						:src="media.url"
						referrerpolicy="no-referrer"
						:alt="media.altText ?? tweetData.text"
						loading="lazy"
						:class="$style.mediaContent"
					/>
				</a>
				<div
					v-else
					:class="$style.mediaItem"
					:style="mediaItems.length === 1 ? singleMediaStyle(media) : undefined"
				>
					<video
						:src="videoSource(media)"
						:poster="media.thumbnail_url"
						:aria-label="i18n.ts.video"
						:class="$style.mediaContent"
						controls
						playsinline
						preload="metadata"
						referrerpolicy="no-referrer"
						:autoplay="media.type === 'gif'"
						:muted="media.type === 'gif'"
						:loop="media.type === 'gif'"
					></video>
				</div>
			</template>
		</div>
	</div>

	<div v-if="tweetData.quote" :class="$style.quoteContainer">
		<header :class="$style.quoteHeader">
			<a :href="`https://twitter.com/${tweetData.quote.author.screen_name}`" target="_blank" rel="noopener noreferrer" :class="$style.quoteAuthorLink">
				<img :src="tweetData.quote.author.avatar_url" referrerpolicy="no-referrer" :alt="`${tweetData.quote.author.name}'s avatar`" :class="$style.quoteAvatar"/>
				<span :class="$style.quoteAuthorName">{{ tweetData.quote.author.name }}</span>
				<i v-if="tweetData.quote.author.verification?.verified" class="ti ti-rosette-discount-check-filled" :class="$style.verifiedIcon"></i>
				<span :class="$style.quoteAuthorScreenName">@{{ tweetData.quote.author.screen_name }}</span>
			</a>
		</header>
		<Mfm v-if="mfmQuoteText" :text="mfmQuoteText" :class="$style.quoteBody"/>
		<div v-if="quoteMediaItems.length > 0" :class="$style.quoteMediaWrapper">
			<button v-if="shouldHideMedia(tweetData.quote) && !quoteMediaRevealed" type="button" :class="$style.sensitiveCover" @click="quoteMediaRevealed = true">
				<span>
					<b><i class="ti ti-eye-exclamation"></i> {{ mediaCoverLabel(tweetData.quote, quoteMediaItems) }}</b>
					<small>{{ i18n.ts.clickToShow }}</small>
				</span>
			</button>
			<div v-else :class="[$style.mediaGrid, $style[`count${Math.min(quoteMediaItems.length, 4)}`]]">
				<template v-for="media in quoteMediaItems" :key="media.id ?? media.url">
					<a
						v-if="media.type === 'photo'"
						:href="media.url"
						target="_blank"
						rel="noopener noreferrer"
						:class="$style.mediaItem"
						:style="quoteMediaItems.length === 1 ? singleMediaStyle(media) : undefined"
					>
						<img
							:src="media.url"
							referrerpolicy="no-referrer"
							:alt="media.altText ?? tweetData.quote?.text"
							loading="lazy"
							:class="$style.mediaContent"
						/>
					</a>
					<div
						v-else
						:class="$style.mediaItem"
						:style="quoteMediaItems.length === 1 ? singleMediaStyle(media) : undefined"
					>
						<video
							:src="videoSource(media)"
							:poster="media.thumbnail_url"
							:aria-label="i18n.ts.video"
							:class="$style.mediaContent"
							controls
							playsinline
							preload="metadata"
							referrerpolicy="no-referrer"
							:autoplay="media.type === 'gif'"
							:muted="media.type === 'gif'"
							:loop="media.type === 'gif'"
						></video>
					</div>
				</template>
			</div>
		</div>
		<div v-if="tweetData.quote.community_note" :class="$style.communityNote">
			<div :class="$style.communityNoteHeader">
				<i class="ti ti-users-group"></i>
				<span>{{ i18n.ts.communityNote }}</span>
			</div>
			<Mfm v-if="mfmQuoteCommunityNoteText" :text="mfmQuoteCommunityNoteText" :class="$style.communityNoteText"/>
		</div>
		<footer :class="$style.quoteFooter">
			<a :href="tweetData.quote.url" target="_blank" rel="noopener noreferrer" :class="$style.statsLink">
				<div :class="$style.stats">
					<span v-if="tweetData.quote.replies != null" :class="$style.statItem">
						<i class="ti ti-message-circle" :class="$style.iconReply"></i> {{ compactNumber(tweetData.quote.replies) }}
					</span>
					<span v-if="tweetData.quote.retweets != null" :class="$style.statItem">
						<i class="ti ti-repeat" :class="$style.iconRetweet"></i> {{ compactNumber(tweetData.quote.retweets) }}
					</span>
					<span v-if="tweetData.quote.quotes != null" :class="$style.statItem">
						<i class="ti ti-quote" :class="$style.iconQuote"></i> {{ compactNumber(tweetData.quote.quotes) }}
					</span>
					<span v-if="tweetData.quote.likes != null" :class="$style.statItem">
						<i class="ti ti-heart" :class="$style.iconLike"></i> {{ compactNumber(tweetData.quote.likes) }}
					</span>
					<span v-if="tweetData.quote.views != null" :class="$style.statItem">
						<i class="ti ti-eye" :class="$style.iconView"></i> {{ compactNumber(tweetData.quote.views) }}
					</span>
				</div>
			</a>
			<a :href="tweetData.quote.url" target="_blank" rel="noopener noreferrer" :class="$style.timestampLink">
				<MkTime v-if="tweetData.quote.created_timestamp" :time="new Date(tweetData.quote.created_timestamp * 1000)" mode="detail"/>
			</a>
		</footer>
	</div>

	<div v-if="tweetData.community_note" :class="$style.communityNote">
		<div :class="$style.communityNoteHeader">
			<i class="ti ti-users-group"></i>
			<span>{{ i18n.ts.communityNote }}</span>
		</div>
		<Mfm v-if="mfmCommunityNoteText" :text="mfmCommunityNoteText" :class="$style.communityNoteText"/>
	</div>

	<footer :class="$style.footer">
		<a :href="tweetData.url" target="_blank" rel="noopener noreferrer" :class="$style.statsLink">
			<div :class="$style.stats">
				<span v-if="tweetData.replies != null" :class="$style.statItem">
					<i class="ti ti-message-circle" :class="$style.iconReply"></i> {{ compactNumber(tweetData.replies) }}
				</span>
				<span v-if="tweetData.retweets != null" :class="$style.statItem">
					<i class="ti ti-repeat" :class="$style.iconRetweet"></i> {{ compactNumber(tweetData.retweets) }}
				</span>
				<span v-if="tweetData.quotes != null" :class="$style.statItem">
					<i class="ti ti-quote" :class="$style.iconQuote"></i> {{ compactNumber(tweetData.quotes) }}
				</span>
				<span v-if="tweetData.likes != null" :class="$style.statItem">
					<i class="ti ti-heart" :class="$style.iconLike"></i> {{ compactNumber(tweetData.likes) }}
				</span>
				<span v-if="tweetData.views != null" :class="$style.statItem">
					<i class="ti ti-eye" :class="$style.iconView"></i> {{ compactNumber(tweetData.views) }}
				</span>
				<span v-if="tweetData.bookmarks != null" :class="$style.statItem">
					<i class="ti ti-bookmark" :class="$style.iconBookmark"></i> {{ compactNumber(tweetData.bookmarks) }}
				</span>
			</div>
		</a>
		<div :class="$style.metaLine">
			<a :href="tweetData.url" target="_blank" rel="noopener noreferrer" :class="$style.timestampLink">
				<MkTime v-if="tweetData.created_timestamp" :time="new Date(tweetData.created_timestamp * 1000)" mode="detail"/>
			</a>
			<span v-if="sourceText" :class="$style.source">{{ sourceText }}</span>
		</div>
	</footer>
</article>
</template>

<script lang="ts" setup>
import { ref, onMounted, computed } from 'vue';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

interface FxTweetVerification {
	verified?: boolean;
	verified_at?: string | null;
	type?: string | null;
}

interface FxTweetAuthor {
	name: string;
	screen_name: string;
	avatar_url: string;
	banner_url?: string;
	verification?: FxTweetVerification;
}

interface FxTweetMediaPhoto {
	id?: string;
	type: 'photo';
	url: string;
	width: number;
	height: number;
	altText?: string;
}

interface FxTweetMediaFormat {
	url: string;
	bitrate?: number;
	container?: string;
	codec?: string;
	content_type?: string;
}

interface FxTweetMediaVideo {
	id?: string;
	type: 'video' | 'gif';
	url: string;
	thumbnail_url: string;
	width: number;
	height: number;
	format?: string;
	duration?: number;
	duration_millis?: number;
	altText?: string;
	formats?: FxTweetMediaFormat[];
	variants?: FxTweetMediaFormat[];
}

interface FxCommunityNoteEntityRef {
	type: string;
	url: string;
	urlType: string;
}

interface FxCommunityNoteEntity {
	fromIndex: number;
	toIndex: number;
	ref: FxCommunityNoteEntityRef;
}

interface FxCommunityNote {
	text: string;
	entities?: FxCommunityNoteEntity[];
}

interface FxTweetTextFacet {
	type: string;
	indices: [number, number];
	display?: string;
	original?: string;
	replacement?: string;
	screen_name?: string;
	text?: string;
}

interface FxTweetRawText {
	text: string;
	display_text_range?: [number, number];
	facets?: FxTweetTextFacet[];
}

type FxTweetMedia = FxTweetMediaPhoto | FxTweetMediaVideo;

interface FxTweet {
	text: string;
	raw_text?: FxTweetRawText;
	author: FxTweetAuthor;
	created_timestamp: number;
	created_at: string;
	media?: {
		all?: FxTweetMedia[];
		photos?: FxTweetMediaPhoto[];
		videos?: FxTweetMediaVideo[];
	};
	lang: string;
	url: string;
	source?: string | null;
	possibly_sensitive?: boolean;
	is_note_tweet: boolean;
	community_note: FxCommunityNote | null;
	replying_to?: string | null;
	replying_to_status?: string | null;
	id_str?: string;
	replies?: number;
	retweets?: number;
	likes?: number;
	bookmarks?: number;
	views?: number;
	quotes?: number;
	quote?: FxTweet;
}

interface FxTwitterApiResponse {
	code: number;
	message: string;
	tweet?: FxTweet;
}

const props = defineProps<{
	tweetId: string;
	screenName: string;
}>();

const fetching = ref(true);
const tweetData = ref<FxTweet | null>(null);
const error = ref<string | null>(null);
const mediaRevealed = ref(false);
const quoteMediaRevealed = ref(false);

const fetchTweetData = async () => {
	fetching.value = true;
	error.value = null;
	try {
		const response = await window.fetch(`https://api.${prefer.s.defaultFxTwitterEmbedProvider}/${props.screenName}/status/${props.tweetId}`);
		if (!response.ok) {
			throw new Error(`HTTP error! status: ${response.status}`);
		}
		const data: FxTwitterApiResponse = await response.json();
		if (data.code !== 200 || !data.tweet) {
			throw new Error(data.message || 'Failed to fetch tweet data from API');
		}
		tweetData.value = data.tweet;
	} catch (err: unknown) {
		if (err instanceof Error) {
			error.value = err.message || 'Failed to load tweet';
		} else {
			error.value = String(err);
		}
		console.error('Failed to fetch FxTwitter data:', err);
	} finally {
		fetching.value = false;
	}
};

onMounted(() => {
	fetchTweetData();
});

const escapeMfmLinkText = (text: string): string => text.replace(/[\[\]]/g, '');

const facetLink = (facet: FxTweetTextFacet, originalText: string): { label: string; url: string } | null => {
	const label = escapeMfmLinkText(facet.display ?? facet.text ?? originalText);

	if (facet.type === 'mention') {
		const screenName = facet.screen_name ?? originalText.replace(/^@/, '');
		return { label, url: `https://twitter.com/${screenName}` };
	}

	if (facet.type === 'hashtag') {
		const hashtag = (facet.text ?? originalText).replace(/^#/, '');
		return { label, url: `https://twitter.com/hashtag/${encodeURIComponent(hashtag)}` };
	}

	const url = facet.replacement ?? facet.original;
	if (url && /^https?:\/\//.test(url)) {
		return { label, url };
	}

	return null;
};

const processPlainTweetText = (text: string | undefined): string | undefined => {
	if (!text) return undefined;
	let processedText = text;

	const twitterMentionRegex = /(?<=^|[^a-zA-Z0-9_])@([a-zA-Z0-9_]{1,15})(?![a-zA-Z0-9_])/g;
	processedText = processedText.replace(twitterMentionRegex, '[$&](https://twitter.com/$1)');

	const twitterHashtagRegex = /#([a-zA-Z0-9_ぁ-んァ-ヶー一-龠々]+)/g;
	processedText = processedText.replace(twitterHashtagRegex, (match, hashtagContent) => {
		return `[${match}](https://twitter.com/hashtag/${encodeURIComponent(hashtagContent)})`;
	});

	return processedText;
};

const processTweetTextForTwitterContext = (tweet: FxTweet | null | undefined): string | undefined => {
	if (!tweet) return undefined;

	const rawText = tweet.raw_text;
	if (!rawText?.text) return processPlainTweetText(tweet.text);

	const displayEnd = rawText.display_text_range?.[1] ?? rawText.text.length;
	let processedText = rawText.text.slice(0, displayEnd);
	const facets = rawText.facets?.filter(facet => facet.indices[0] < displayEnd) ?? [];

	for (const facet of [...facets].sort((a, b) => b.indices[0] - a.indices[0])) {
		const [from, to] = facet.indices;
		if (facet.type === 'media') {
			processedText = processedText.slice(0, from) + processedText.slice(Math.min(to, displayEnd));
			continue;
		}

		const originalText = processedText.slice(from, Math.min(to, displayEnd));
		const link = facetLink(facet, originalText);
		if (link == null) continue;
		processedText = processedText.slice(0, from) + `[${link.label}](${link.url})` + processedText.slice(Math.min(to, displayEnd));
	}

	return processedText.trim() || tweet.text;
};

const mfmTweetText = computed(() => processTweetTextForTwitterContext(tweetData.value));
const mfmQuoteText = computed(() => processTweetTextForTwitterContext(tweetData.value?.quote));

const processCommunityNoteText = (note: FxCommunityNote | null | undefined): string | undefined => {
	if (!note?.text) return undefined;

	let processedText = note.text;
	const entities = note.entities;

	if (entities?.length) {
		const sortedEntities = [...entities].sort((a, b) => b.fromIndex - a.fromIndex);

		for (const entity of sortedEntities) {
			const originalUrlText = processedText.substring(entity.fromIndex, entity.toIndex);
			const targetUrl = entity.ref.url;
			const markdownLink = `[${escapeMfmLinkText(originalUrlText)}](${targetUrl})`;
			processedText =
				processedText.substring(0, entity.fromIndex) +
				markdownLink +
				processedText.substring(entity.toIndex);
		}
	}

	return processedText;
};

const mfmCommunityNoteText = computed(() => processCommunityNoteText(tweetData.value?.community_note));
const mfmQuoteCommunityNoteText = computed(() => processCommunityNoteText(tweetData.value?.quote?.community_note));

const mediaItems = computed((): FxTweetMedia[] => {
	return tweetData.value?.media?.all || tweetData.value?.media?.photos || tweetData.value?.media?.videos || [];
});

const quoteMediaItems = computed((): FxTweetMedia[] => {
	return tweetData.value?.quote?.media?.all || tweetData.value?.quote?.media?.photos || tweetData.value?.quote?.media?.videos || [];
});

const shouldHideMedia = (tweet: FxTweet | null | undefined): boolean => {
	if (!tweet) return false;
	return prefer.s.nsfw === 'force' || prefer.s.dataSaver.media || (tweet.possibly_sensitive === true && prefer.s.nsfw !== 'ignore');
};

const mediaCoverLabel = (tweet: FxTweet | null | undefined, media: FxTweetMedia[]): string => {
	if (tweet?.possibly_sensitive) return i18n.ts.sensitive;
	return media[0]?.type === 'photo' ? i18n.ts.image : i18n.ts.video;
};

const sourceText = computed(() => {
	const source = tweetData.value?.source;
	if (!source) return null;
	const element = window.document.createElement('div');
	element.innerHTML = source;
	return element.textContent?.trim() || null;
});

function singleMediaStyle(media: FxTweetMedia) {
	if (!media.width || !media.height) return undefined;
	return {
		aspectRatio: `${media.width} / ${media.height}`,
	};
}

function proxiedTwitterVideoUrl(url: string): string {
	try {
		const parsed = new URL(url);
		if (parsed.protocol === 'https:' && parsed.hostname === 'video.twimg.com') {
			return `/twitter-media?url=${encodeURIComponent(url)}`;
		}
	} catch {
		// 不正なURLはそのまま video 要素に渡さない
	}
	return url;
}

function videoSource(media: FxTweetMediaVideo): string {
	const variants = [
		...(media.variants ?? []),
		...(media.formats ?? []),
	].filter(variant => {
		const mime = variant.content_type ?? (variant.container === 'mp4' ? 'video/mp4' : undefined);
		return mime === 'video/mp4' && variant.url;
	});

	const bestVariant = variants.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
	return proxiedTwitterVideoUrl(bestVariant?.url ?? media.url);
}

function compactNumber(value: number): string {
	return Intl.NumberFormat(undefined, {
		notation: value >= 10000 ? 'compact' : 'standard',
		maximumFractionDigits: 1,
	}).format(value);
}
</script>

<style lang="scss" module>
.tweetContainer {
	border: 1px solid var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	padding: 14px 16px 12px;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	max-width: 550px;
	margin: 0 auto;
	container-type: inline-size;
}

.error, .loading {
	padding: 16px;
	text-align: center;
	color: var(--MI_THEME-fg);
}

.errorIcon {
	font-size: 1.5em;
	color: var(--MI_THEME-warn);
}

.errorMessage {
	font-size: 0.85em;
	color: var(--MI_THEME-fgTransparent);
	overflow-wrap: anywhere;
}

.header {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-bottom: 10px;
}

.avatarLink {
	flex-shrink: 0;
}

.avatar {
	width: 44px;
	height: 44px;
	border-radius: 50%;
	display: block;
}

.authorInfo {
	display: flex;
	flex-direction: column;
	min-width: 0;
}

.authorNameLink {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	color: inherit;
	text-decoration: none;

	&:hover .authorName {
		text-decoration: underline;
	}
}

.authorName {
	font-weight: bold;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.verifiedIcon {
	color: var(--MI_THEME-accent);
	flex-shrink: 0;
}

.authorScreenName {
	color: var(--MI_THEME-fgTransparent);
	font-size: 0.88em;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.openLink {
	margin-left: auto;
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	border-radius: 50%;
	color: var(--MI_THEME-fgTransparent);
	text-decoration: none;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
		color: var(--MI_THEME-fg);
	}
}

.replyingTo {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	font-size: 0.85em;
	color: var(--MI_THEME-fgTransparent);
	text-decoration: none;
	margin-bottom: 4px;

	&:hover {
		text-decoration: underline;
	}
}

.body {
	margin-bottom: 12px;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	line-height: 1.45;

	a {
		color: var(--MI_THEME-accent);
		text-decoration: none;

		&:hover {
			text-decoration: underline;
		}
	}
}

.mediaWrapper {
	position: relative;
	margin-bottom: 12px;
}

.sensitiveCover {
	width: 100%;
	min-height: 180px;
	border: 0;
	border-radius: calc(var(--MI-radius) - 2px);
	background: var(--MI_THEME-bg);
	color: var(--MI_THEME-fg);
	cursor: pointer;

	> span {
		display: inline-flex;
		flex-direction: column;
		gap: 6px;
		align-items: center;
	}

	small {
		color: var(--MI_THEME-fgTransparent);
	}
}

.mediaGrid {
	display: grid;
	gap: 4px;
	overflow: hidden;
	border-radius: calc(var(--MI-radius) - 2px);
	background: var(--MI_THEME-bg);

	&.count2,
	&.count3,
	&.count4 {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		aspect-ratio: 16 / 9;
	}

	&.count2 {
		grid-template-rows: 1fr;
	}

	&.count3,
	&.count4 {
		grid-template-rows: repeat(2, 1fr);
	}

	&.count3 .mediaItem:first-child {
		grid-row: span 2;
	}
}

.mediaItem {
	position: relative;
	display: block;
	min-width: 0;
	min-height: 0;
	height: 100%;
	overflow: hidden;
	background: var(--MI_THEME-bg);
	color: inherit;
	text-decoration: none;
	max-height: min(510px, 70vh);
}

.mediaContent {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.count1 .mediaContent {
	object-fit: contain;
	background: var(--MI_THEME-bg);
}

.quoteContainer {
	border: 1px solid var(--MI_THEME-divider);
	border-radius: calc(var(--MI-radius) - 2px);
	padding: 10px 12px;
	margin-top: 12px;
	margin-bottom: 12px;
	font-size: 0.92em;
	background: var(--MI_THEME-bg);
}

.quoteHeader {
	display: flex;
	align-items: center;
	margin-bottom: 8px;
}

.quoteAuthorLink {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	min-width: 0;
	color: inherit;
	text-decoration: none;

	&:hover .quoteAuthorName {
		text-decoration: underline;
	}
}

.quoteAvatar {
	width: 22px;
	height: 22px;
	border-radius: 50%;
}

.quoteAuthorName {
	font-weight: bold;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.quoteAuthorScreenName {
	color: var(--MI_THEME-fgTransparent);
	font-size: 0.9em;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.quoteBody {
	margin-bottom: 8px;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	font-size: 0.96em;

	a {
		color: var(--MI_THEME-accent);
		text-decoration: none;

		&:hover {
			text-decoration: underline;
		}
	}
}

.quoteMediaWrapper {
	margin-bottom: 8px;
}

.quoteFooter {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	margin-top: 8px;
	color: var(--MI_THEME-fgTransparent);
	font-size: 0.9em;

	.stats {
		gap: 10px;
	}
}

.communityNote {
	border: 1px solid var(--MI_THEME-warn);
	background: rgba(var(--MI_THEME-warn-rgb), 0.1);
	border-radius: calc(var(--MI-radius) - 2px);
	padding: 10px;
	margin-top: 12px;
	font-size: 0.9em;
}

.communityNoteHeader {
	display: flex;
	align-items: center;
	gap: 6px;
	font-weight: bold;
	margin-bottom: 8px;
	color: var(--MI_THEME-warn);
}

.communityNoteText {
	white-space: pre-wrap;
	overflow-wrap: anywhere;

	a {
		color: var(--MI_THEME-accent);
		text-decoration: none;

		&:hover {
			text-decoration: underline;
		}
	}
}

.footer {
	font-size: 0.85em;
	color: var(--MI_THEME-fgTransparent);
	margin-top: 10px;
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.stats {
	display: flex;
	gap: 14px;
	align-items: center;
	flex-wrap: wrap;
}

.statItem {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	cursor: default;
	font-variant-numeric: tabular-nums;

	i {
		font-size: 1.1em;
	}
}

.iconReply {
	color: var(--MI_THEME-link);
}

.iconRetweet {
	color: var(--MI_THEME-renote);
}

.iconQuote {
	color: var(--MI_THEME-accent);
}

.iconLike {
	color: var(--MI_THEME-love);
}

.iconView {
	color: var(--MI_THEME-notif);
}

.iconBookmark {
	color: var(--MI_THEME-info);
}

.statsLink {
	text-decoration: none;
	color: inherit;

	&:hover .statItem {
		text-decoration: underline;
	}
}

.metaLine {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	min-width: 0;
}

.timestampLink {
	color: var(--MI_THEME-fgTransparent);
	text-decoration: none;
	white-space: nowrap;

	&:hover {
		text-decoration: underline;
	}
}

.source {
	color: var(--MI_THEME-fgTransparent);
	font-size: 0.9em;
	text-align: right;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

@container (max-width: 420px) {
	.tweetContainer {
		padding: 12px;
	}

	.stats {
		gap: 10px;
	}

	.metaLine {
		align-items: flex-start;
		flex-direction: column;
		gap: 2px;
	}

	.source {
		text-align: left;
	}
}
</style>
