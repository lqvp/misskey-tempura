<!--
SPDX-FileCopyrightText: chan-mai
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" class="_gaps_s">
	<div :class="$style.section">
		<div :class="$style.sectionHeader">
			<div :class="$style.sectionLabel">{{ i18n.ts._monoIcon.color }}</div>
		</div>
		<div :class="$style.colorRow">
			<button
				class="_button"
				:class="$style.preview"
				:style="{ backgroundColor: selectedColor }"
				:disabled="locked"
				:aria-label="i18n.ts._monoIcon.color"
				:aria-expanded="panelOpen"
				:aria-controls="panelId"
				@click="togglePanel"
			></button>
			<MkInput
				:class="$style.colorInput"
				:modelValue="textInput"
				:disabled="locked"
				placeholder="#rrggbb"
				:spellcheck="false"
				@change="onTextInputChange"
			/>
		</div>
		<div v-show="panelOpen" ref="panelWrapEl" :class="$style.pickerPanelWrap">
			<div :id="panelId" class="_popup" :class="$style.pickerPanel">
				<div ref="planeEl" :class="$style.plane" :style="planeStyle" @pointerdown="onPlanePointerDown">
					<div :class="$style.planeMarker" :style="planeMarkerStyle"></div>
				</div>
				<div ref="hueEl" :class="$style.hueBar" :style="{ background: HUE_GRADIENT }" @pointerdown="onHuePointerDown">
					<div :class="$style.hueMarker" :style="hueMarkerStyle"></div>
				</div>
				<div :class="$style.pickerFooter">
					<div :class="$style.pickerPreview" :style="{ backgroundColor: selectedColor }"></div>
					<div :class="$style.pickerValue">{{ selectedColor }}</div>
				</div>
			</div>
		</div>
	</div>

	<div :class="$style.section">
		<div :class="$style.sectionHeader">
			<div :class="$style.sectionLabel">{{ i18n.ts._monoIcon.palette }}</div>
			<button class="_button" :class="$style.regenerate" :disabled="locked" @click="regeneratePalette">
				<i class="ti ti-refresh" :class="{ [$style.spinning]: paletteLoading }"></i>
				<span>{{ i18n.ts._monoIcon.regeneratePalette }}</span>
			</button>
		</div>
		<div :class="$style.swatches">
			<button
				v-for="color in palette"
				:key="color"
				class="_button"
				:class="[$style.swatch, { [$style.swatchActive]: color === selectedColor }]"
				:style="{ backgroundColor: color }"
				:disabled="locked"
				:title="color"
				:aria-label="color"
				@click="selectColor(color)"
			></button>
		</div>
	</div>

	<div v-if="showApplyButton" class="_buttons" :class="$style.applyActions">
		<MkButton primary :disabled="locked || !colorTextValid || !hasCommittedColor" @click="emit('apply')"><i class="ti ti-check"></i> {{ i18n.ts.apply }}</MkButton>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, useId, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { hexToHsv, hsvToHex, normalizeMonoIconColor } from '@/utility/mono-icon-color.js';

const HUE_GRADIENT = 'linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)';

const props = withDefaults(defineProps<{
	modelValue: string | null;
	applying?: boolean;
	disabled?: boolean;
	showApplyButton?: boolean;
}>(), {
	applying: false,
	disabled: false,
	showApplyButton: true,
});

const emit = defineEmits<{
	(ev: 'update:modelValue', value: string): void;
	(ev: 'userSelect', value: string): void;
	(ev: 'apply'): void;
	(ev: 'busyChange', busy: boolean): void;
	(ev: 'textValidityChange', valid: boolean): void;
}>();

const panelId = `mono-icon-picker-panel-${useId()}`;
const rootEl = useTemplateRef<HTMLDivElement>('rootEl');
const planeEl = useTemplateRef<HTMLDivElement>('planeEl');
const hueEl = useTemplateRef<HTMLDivElement>('hueEl');
const panelWrapEl = useTemplateRef<HTMLDivElement>('panelWrapEl');
const palette = ref<string[]>([]);
const paletteLoading = ref(true);
const selectedColor = ref<string>(normalizeMonoIconColor(props.modelValue ?? '') ?? '#ffffff');
const hasCommittedColor = ref(normalizeMonoIconColor(props.modelValue ?? '') != null);
const textInput = ref<string>(selectedColor.value);
const panelOpen = ref(false);
const hsv = reactive({ h: 0, s: 0, v: 1 });
const locked = computed(() => props.applying || props.disabled || paletteLoading.value);
const colorTextValid = computed(() => normalizeMonoIconColor(textInput.value) != null);

const planeStyle = computed(() => ({
	background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h}, 100%, 50%))`,
}));
const planeMarkerStyle = computed(() => ({
	left: `${hsv.s * 100}%`,
	top: `${(1 - hsv.v) * 100}%`,
	backgroundColor: selectedColor.value,
}));
const hueMarkerStyle = computed(() => ({
	left: `${(hsv.h / 360) * 100}%`,
	backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
}));

let dragging = false;
let detachDrag: (() => void) | null = null;
let runningAnim: Animation | null = null;
let panelClosing = false;

function syncHsv(hex: string): void {
	if (dragging) return;

	const parsed = hexToHsv(hex);
	if (parsed == null) return;

	// 無彩色では色相を保持
	if (parsed.s >= 0.02) hsv.h = parsed.h;
	hsv.s = parsed.s;
	hsv.v = parsed.v;
}

function stopPanelAnim(): void {
	if (runningAnim == null) return;

	runningAnim.onfinish = null;
	runningAnim.oncancel = null;
	runningAnim.cancel();
	runningAnim = null;
}

function clearPanelState(): void {
	stopPanelAnim();
	panelClosing = false;
}

async function openPanel(): Promise<void> {
	let el = panelWrapEl.value;
	const startHeight = el?.getBoundingClientRect().height ?? 0;

	clearPanelState();
	panelOpen.value = true;

	if (el == null || !prefer.s.animation) return;

	await nextTick();
	el = panelWrapEl.value;
	if (el == null || !prefer.s.animation) return;

	const endHeight = el.scrollHeight;
	if (startHeight >= endHeight) return;

	const anim = el.animate([{
		height: `${startHeight}px`,
		opacity: 0,
	}, {
		height: `${endHeight}px`,
		opacity: 1,
	}], {
		duration: 250,
		easing: 'ease',
	});
	runningAnim = anim;
	anim.onfinish = () => {
		if (runningAnim === anim) runningAnim = null;
	};
}

function closePanel(): void {
	const el = panelWrapEl.value;
	if (el == null || !panelOpen.value) {
		panelOpen.value = false;
		return;
	}

	const startHeight = el.getBoundingClientRect().height;
	const animated = prefer.s.animation;
	clearPanelState();

	if (!animated || startHeight === 0) {
		panelOpen.value = false;
		return;
	}

	const anim = el.animate([{
		height: `${startHeight}px`,
		opacity: 1,
	}, {
		height: '0px',
		opacity: 0,
	}], {
		duration: 250,
		easing: 'ease',
	});
	panelClosing = true;
	runningAnim = anim;
	anim.onfinish = () => {
		if (runningAnim !== anim) return;

		runningAnim = null;
		panelClosing = false;
		panelOpen.value = false;
	};
}

function togglePanel(): void {
	if (panelOpen.value && !panelClosing) {
		closePanel();
	} else {
		void openPanel();
	}
}

function onWindowPointerDown(ev: PointerEvent): void {
	if (!panelOpen.value || panelClosing) return;
	const root = rootEl.value;
	if (root == null || ev.target == null) return;
	if (!root.contains(ev.target as Node)) closePanel();
}

function onWindowKeydown(ev: KeyboardEvent): void {
	if (ev.key !== 'Escape' || !panelOpen.value || panelClosing) return;
	ev.preventDefault();
	ev.stopPropagation();
	closePanel();
}

function commitColor(value: string, notifyUser: boolean): boolean {
	const normalized = normalizeMonoIconColor(value);
	if (normalized == null) return false;

	selectedColor.value = normalized;
	hasCommittedColor.value = true;
	emit('update:modelValue', normalized);
	if (notifyUser) emit('userSelect', normalized);
	syncHsv(normalized);
	return true;
}

function applyColor(value: string, notifyUser: boolean): void {
	if (!commitColor(value, notifyUser)) return;

	textInput.value = selectedColor.value;
}

function selectColor(color: string): void {
	if (locked.value) return;
	applyColor(color, true);
}

function onTextInputChange(ev: InputEvent): void {
	if (locked.value) return;

	textInput.value = (ev.target as HTMLInputElement).value;
	commitColor(textInput.value, true);
}

function commitHsv(): void {
	const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
	if (commitColor(hex, true)) textInput.value = hex;
}

function updateFromPlane(ev: PointerEvent): void {
	const el = planeEl.value;
	if (el == null) return;

	const rect = el.getBoundingClientRect();
	hsv.s = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
	hsv.v = 1 - Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
	commitHsv();
}

function updateFromHue(ev: PointerEvent): void {
	const el = hueEl.value;
	if (el == null) return;

	const rect = el.getBoundingClientRect();
	hsv.h = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)) * 359.9;
	commitHsv();
}

function startDrag(ev: PointerEvent, update: (ev: PointerEvent) => void): void {
	if (dragging) return;
	ev.preventDefault();
	detachDrag?.();
	dragging = true;
	update(ev);

	const pointerId = ev.pointerId;

	const onUp = (event: PointerEvent): void => {
		if (event.pointerId !== pointerId) return;
		detachDrag?.();
	};

	const onCancel = (event: PointerEvent): void => {
		if (event.pointerId !== pointerId) return;
		detachDrag?.();
	};

	const onMove = (event: PointerEvent): void => {
		if (event.pointerId !== pointerId) return;
		update(event);
	};

	const detach = (): void => {
		dragging = false;
		detachDrag = null;
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', onUp);
		window.removeEventListener('pointercancel', onCancel);
	};

	detachDrag = detach;
	window.addEventListener('pointermove', onMove);
	window.addEventListener('pointerup', onUp);
	window.addEventListener('pointercancel', onCancel);
}

function onPlanePointerDown(ev: PointerEvent): void {
	if (locked.value) return;
	startDrag(ev, updateFromPlane);
}

function onHuePointerDown(ev: PointerEvent): void {
	if (locked.value) return;
	startDrag(ev, updateFromHue);
}

async function loadPalette(applyInitial: boolean): Promise<void> {
	paletteLoading.value = true;
	emit('busyChange', true);

	try {
		const res = await misskeyApi('i/mono-icon-palette', {});
		palette.value = res.colors;
		if (applyInitial && props.modelValue == null) {
			applyColor(res.initial, false);
		}
	} catch {
		paletteLoading.value = false;
		emit('busyChange', false);
		await os.alert({
			type: 'error',
			text: i18n.ts._monoIcon.applyError,
		});
		return;
	}

	paletteLoading.value = false;
	emit('busyChange', false);
}

function regeneratePalette(): void {
	if (locked.value) return;
	void loadPalette(true);
}

onMounted(() => {
	void loadPalette(true);
	emit('textValidityChange', colorTextValid.value);
});

onUnmounted(() => {
	detachDrag?.();
	window.removeEventListener('pointerdown', onWindowPointerDown, true);
	window.removeEventListener('keydown', onWindowKeydown, true);
	clearPanelState();
});

watch(panelOpen, (open) => {
	if (open) {
		window.addEventListener('pointerdown', onWindowPointerDown, true);
		window.addEventListener('keydown', onWindowKeydown, true);
	} else {
		window.removeEventListener('pointerdown', onWindowPointerDown, true);
		window.removeEventListener('keydown', onWindowKeydown, true);
	}
});

watch(colorTextValid, (valid) => {
	emit('textValidityChange', valid);
});

watch(() => props.modelValue, (value) => {
	if (value == null) return;

	const normalized = normalizeMonoIconColor(value);
	if (normalized == null) return;
	if (normalized === selectedColor.value) return;

	selectedColor.value = normalized;
	hasCommittedColor.value = true;
	textInput.value = normalized;
	syncHsv(normalized);
});

syncHsv(selectedColor.value);
</script>

<style lang="scss" module>
.section {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.sectionHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.sectionLabel {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.regenerate {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	flex-shrink: 0;
	padding: 4px 6px;
	border-radius: var(--MI-radius);
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
	transition: color 0.1s ease-out;

	&:not(:disabled):hover {
		color: var(--MI_THEME-accent);
	}

	&:disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}
}

.spinning {
	animation: spin 1s linear infinite;
}

.swatches {
	display: grid;
	grid-template-columns: repeat(6, 1fr);
	gap: 8px;
}

.swatch {
	aspect-ratio: 1;
	border-radius: var(--MI-radius);
	box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--MI_THEME-fg) 15%, transparent);
	transition: transform 0.1s ease-out;

	&:disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.swatchActive {
	outline: 2px solid var(--MI_THEME-accent);
	outline-offset: 2px;
}

.colorRow {
	display: flex;
	align-items: center;
	gap: 8px;
}

.preview {
	flex-shrink: 0;
	width: 36px;
	height: 36px;
	border-radius: 6px;
	box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--MI_THEME-fg) 15%, transparent);

	&:disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.colorInput {
	flex-grow: 1;
	min-width: 0;
}

.pickerPanelWrap {
	box-sizing: border-box;
	overflow: hidden;
}

.pickerPanel {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 12px;
}

.plane {
	position: relative;
	height: 160px;
	border-radius: 6px;
	cursor: crosshair;
	touch-action: none;
	user-select: none;
}

.planeMarker,
.hueMarker {
	position: absolute;
	width: 14px;
	height: 14px;
	border: solid 2px var(--MI_THEME-fgOnAccent);
	border-radius: 50%;
	box-shadow: 0 0 0 1px color-mix(in srgb, var(--MI_THEME-fg) 30%, transparent);
	transform: translate(-50%, -50%);
	pointer-events: none;
}

.hueBar {
	position: relative;
	height: 12px;
	border-radius: 6px;
	cursor: pointer;
	touch-action: none;
	user-select: none;
}

.hueMarker {
	top: 50%;
}

.pickerFooter {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 0.85em;
}

.pickerPreview {
	flex-shrink: 0;
	width: 20px;
	height: 20px;
	border-radius: 4px;
	box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--MI_THEME-fg) 15%, transparent);
}

.pickerValue {
	font-family: monospace;
	letter-spacing: 0.05em;
}

.applyActions {
	justify-content: flex-end;
	margin-top: 8px;
}

@media (hover: hover) and (pointer: fine) {
	.swatch:not(:disabled):hover {
		transform: scale(1.05);
	}
}

@media (prefers-reduced-motion: reduce) {
	.spinning {
		animation: none;
	}

	.swatch {
		transition: none;

		&:not(:disabled):hover {
			transform: none;
		}
	}
}

@keyframes spin {
	from { transform: rotate(0deg); }
	to { transform: rotate(360deg); }
}
</style>
