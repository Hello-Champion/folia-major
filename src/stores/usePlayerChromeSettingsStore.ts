import { sharedModuleState } from '../mods/runtime/sharedModuleState';
// src/stores/usePlayerChromeSettingsStore.ts
// What the player page shows around the lyrics: the progress bar, the back and track-switch
// buttons, the titlebar, the transparent background and the auto-hide behaviour.
//
// Split out of useSettingsUiStore.
//
// @note 这里除 player_header_blur 以外的设置（播放页控件、标题栏、鼠标指针、透明背景、系统材质）是用户明确决定
// 「不进外观配置导入导出」的（2026-11-08）：配置码也用于 web 版 OBS 链接，只加 OBS 页面看得到的，
// OBS 页面隐藏了这些控件。不要按 settings-feature-integration「视觉设置必须进
// buildCurrentConfig / compressConfig / decompressConfig / validKeys / handleImportConfig」的规则把它们补进短码或 JSON。

import { create } from 'zustand';
import i18n from '../i18n/config';
import {
    DEFAULT_CAPSULE_ISLAND,
    DEFAULT_PLAYER_CONTROL_SLOT_PRIMARY,
    DEFAULT_PLAYER_CONTROL_SLOT_SECONDARY,
    isPlayerControlSlotActionId,
    normalizeCapsuleIsland,
    placePlayerControl,
    type PlayerControlLayout,
    type PlayerControlSlotActionId,
} from '../types/playerControlSlots';
import { NATIVE_BLUR_SUPPORTED } from '../utils/nativeBlurSupport';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX } from '../utils/playerBottomBarLayout';
import { getStoredBoolean, setStoredBoolean, getStoredString, readStoredString, setStoredString } from './storagePrimitives';
import { setStatusMessage } from './useStatusMessageStore';

const PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY = 'player_bottom_bar_offset';
const PLAYER_CONTROL_SLOT_PRIMARY_STORAGE_KEY = 'player_control_slot_primary';
const PLAYER_CONTROL_SLOT_SECONDARY_STORAGE_KEY = 'player_control_slot_secondary';
// 一次性迁移标记：旧版本没存过选择时右侧槽位也是 lyrics-timeline（旧默认），现在默认隐藏。
const PLAYER_CONTROL_SLOT_SECONDARY_HIDDEN_MIGRATED_KEY = 'player_control_slot_secondary_hidden_v1';
const PLAYER_CONTROL_SLOT_PRIMARY_HIDDEN_MIGRATED_KEY = 'player_control_slot_primary_hidden_v1';
const PLAYER_CAPSULE_ISLAND_STORAGE_KEY = 'player_capsule_island';
const PLAYER_VOLUME_BUTTON_LAYOUT_STORAGE_KEY = 'player_volume_button_layout';
const PLAYER_BOTTOM_BAR_GLASS_STORAGE_KEY = 'player_bottom_bar_glass';
const PLAYER_BOTTOM_BAR_GLASS_BLUR_STORAGE_KEY = 'player_bottom_bar_glass_blur';
const PLAYER_BOTTOM_BAR_GLASS_OPACITY_STORAGE_KEY = 'player_bottom_bar_glass_opacity';
const PLAYER_BOTTOM_BAR_GLASS_BRIGHTNESS_STORAGE_KEY = 'player_bottom_bar_glass_brightness';
const PLAYER_BOTTOM_BAR_GLASS_SATURATE_STORAGE_KEY = 'player_bottom_bar_glass_saturate';
const PLAYER_BOTTOM_BAR_GLASS_GLOW_STORAGE_KEY = 'player_bottom_bar_glass_glow';
const GLOBAL_GLASS_ENABLED_STORAGE_KEY = 'global_glass_enabled';
const GLOBAL_GLASS_BLUR_STORAGE_KEY = 'global_glass_blur';
const GLOBAL_GLASS_OPACITY_STORAGE_KEY = 'global_glass_opacity';
const GLOBAL_GLASS_BRIGHTNESS_STORAGE_KEY = 'global_glass_brightness';
const GLOBAL_GLASS_SATURATE_STORAGE_KEY = 'global_glass_saturate';
const GLOBAL_GLASS_GLOW_STORAGE_KEY = 'global_glass_glow';
/** 开屏动画开关：启动时是否显示 index.html 内联的 Folia 标题与波形遮罩。 */
const SHOW_SPLASH_ANIMATION_STORAGE_KEY = 'show_splash_animation';

/** 玻璃参数默认值：与 playerBarGlass.ts 里复刻 Mineradio 的原始配方一致。 */
export const DEFAULT_GLASS_BLUR_PX = 12;
export const DEFAULT_GLASS_OPACITY_PERCENT = 10;
export const DEFAULT_GLASS_BRIGHTNESS = 1.16;
export const DEFAULT_GLASS_SATURATE = 1.8;
export const DEFAULT_GLASS_GLOW = 0.16;

const GLASS_BLUR_MIN_PX = 0;
const GLASS_BLUR_MAX_PX = 48;
const GLASS_OPACITY_MIN_PERCENT = 0;
const GLASS_OPACITY_MAX_PERCENT = 100;
const GLASS_BRIGHTNESS_MIN = 0.3;
const GLASS_BRIGHTNESS_MAX = 2.5;
const GLASS_SATURATE_MIN = 0.5;
const GLASS_SATURATE_MAX = 3;
const GLASS_GLOW_MIN = 0;
const GLASS_GLOW_MAX = 0.5;

/** 音量按钮在底部控制条上的位置。 */
export type PlayerVolumeButtonLayout = 'row' | 'corner';

/** 读取持久化的有限数值；缺省或越界时回退到 fallback，并夹在 [min, max] 内。 */
const readStoredNumber = (key: string, fallback: number, min: number, max: number): number => {
    if (typeof window === 'undefined') {
        return fallback;
    }
    const parsed = parseFloat(localStorage.getItem(key) ?? '');
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, parsed));
};

const writeStoredNumber = (key: string, value: number): void => {
    if (typeof window !== 'undefined') {
        localStorage.setItem(key, String(value));
    }
};

/** 全局玻璃开关：无独立记录时跟随底部玻璃开关，避免迁移后全局玻璃行为突变。 */
const readStoredGlobalGlassEnabled = (): boolean => {
    if (typeof window === 'undefined') {
        return false;
    }
    const saved = localStorage.getItem(GLOBAL_GLASS_ENABLED_STORAGE_KEY);
    if (saved !== null) {
        return saved === 'true';
    }
    return localStorage.getItem(PLAYER_BOTTOM_BAR_GLASS_STORAGE_KEY) === 'true';
};

const isPlayerVolumeButtonLayout = (value: string | null): value is PlayerVolumeButtonLayout =>
    value === 'row' || value === 'corner';

/** row = 与进度条同一排（进度条右侧）；corner = 展开态右上角槽位。默认 row，与用户当前看到的布局一致。 */
const readStoredVolumeButtonLayout = (): PlayerVolumeButtonLayout => {
    if (typeof window === 'undefined') {
        return 'row';
    }
    const saved = localStorage.getItem(PLAYER_VOLUME_BUTTON_LAYOUT_STORAGE_KEY);
    return isPlayerVolumeButtonLayout(saved) ? saved : 'row';
};

/** All platforms default to the right; explicit choices are kept and malformed values ignored. */
const readTitlebarSide = (): 'left' | 'right' => {
    const fallback = 'right';
    const value = getStoredString('window_titlebar_side', fallback);
    return value === 'left' || value === 'right' ? value : fallback;
};

/** Reads the persisted lower-bounded offset; the viewport-dependent upper bound is applied by consumers. */
const readStoredPlayerBottomBarOffset = (): number => {
    if (typeof window === 'undefined') {
        return PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
    }

    const parsed = parseFloat(localStorage.getItem(PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY) ?? '');
    if (!Number.isFinite(parsed)) {
        return PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
    }

    return Math.max(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, Math.round(parsed));
};

const readStoredPlayerControlSlot = (
    key: string,
    fallback: PlayerControlSlotActionId,
): PlayerControlSlotActionId => {
    if (typeof window === 'undefined') {
        return fallback;
    }

    const saved = localStorage.getItem(key);
    return isPlayerControlSlotActionId(saved) ? saved : fallback;
};

/** 浮岛清单（JSON 数组）；没存过、坏了都用默认。槽位里已有的去掉。 */
const readStoredCapsuleIsland = (slots: readonly PlayerControlSlotActionId[]): PlayerControlSlotActionId[] => {
    const raw = readStoredString(PLAYER_CAPSULE_ISLAND_STORAGE_KEY);
    if (raw === null) {
        return normalizeCapsuleIsland(DEFAULT_CAPSULE_ISLAND, slots);
    }
    try {
        return normalizeCapsuleIsland(JSON.parse(raw), slots);
    } catch {
        return normalizeCapsuleIsland(DEFAULT_CAPSULE_ISLAND, slots);
    }
};

const writeStoredPlayerControlLayout = (layout: PlayerControlLayout) => {
    setStoredString(PLAYER_CONTROL_SLOT_PRIMARY_STORAGE_KEY, layout.primary);
    setStoredString(PLAYER_CONTROL_SLOT_SECONDARY_STORAGE_KEY, layout.secondary);
    setStoredString(PLAYER_CAPSULE_ISLAND_STORAGE_KEY, JSON.stringify(layout.island));
};

const readStoredSlotPrimary = (): PlayerControlSlotActionId => {
    const stored = readStoredPlayerControlSlot(
        PLAYER_CONTROL_SLOT_PRIMARY_STORAGE_KEY,
        DEFAULT_PLAYER_CONTROL_SLOT_PRIMARY,
    );
    if (typeof window === 'undefined') return stored;
    if (localStorage.getItem(PLAYER_CONTROL_SLOT_PRIMARY_HIDDEN_MIGRATED_KEY) === 'done') return stored;
    // 迁移一次：左槽位还是旧默认（loop）时当作没选过，改成隐藏；之后用户自己选回来照旧。
    localStorage.setItem(PLAYER_CONTROL_SLOT_PRIMARY_HIDDEN_MIGRATED_KEY, 'done');
    return stored === 'loop' ? 'hidden' : stored;
};
const initialSlotPrimary = readStoredSlotPrimary();
// 两个槽位存成同一个（旧版本手改过存储）时，右边那个回到默认，不让一个控件出现两次。
const readStoredSlotSecondary = (): PlayerControlSlotActionId => {
    const stored = readStoredPlayerControlSlot(
        PLAYER_CONTROL_SLOT_SECONDARY_STORAGE_KEY,
        DEFAULT_PLAYER_CONTROL_SLOT_SECONDARY,
    );
    if (typeof window === 'undefined') return stored;
    if (localStorage.getItem(PLAYER_CONTROL_SLOT_SECONDARY_HIDDEN_MIGRATED_KEY) === 'done') return stored;
    // 迁移一次：右槽位还是旧默认（lyrics-timeline）时当作没选过，改成隐藏；之后用户自己选回来照旧。
    localStorage.setItem(PLAYER_CONTROL_SLOT_SECONDARY_HIDDEN_MIGRATED_KEY, 'done');
    return stored === 'lyrics-timeline' ? 'hidden' : stored;
};
const storedSlotSecondary = readStoredSlotSecondary();
const initialSlotSecondary = storedSlotSecondary !== initialSlotPrimary
    ? storedSlotSecondary
    : initialSlotPrimary === DEFAULT_PLAYER_CONTROL_SLOT_SECONDARY ? DEFAULT_PLAYER_CONTROL_SLOT_PRIMARY : DEFAULT_PLAYER_CONTROL_SLOT_SECONDARY;

export type PlayerChromeSettingsState = {
    hidePlayerProgressBar: boolean;
    /** A small notch in the progress bar where the chorus starts, for lyrics whose source marked it. */
    progressBarChorusMarker: boolean;
    playerBottomBarOffset: number;
    playerControlSlotPrimary: PlayerControlSlotActionId;
    playerControlSlotSecondary: PlayerControlSlotActionId;
    /** 指针停在胶囊上浮出的那一排，按用户摆的顺序（不含两个槽位里的）。 */
    playerCapsuleIsland: readonly PlayerControlSlotActionId[];
    hidePlayerRightPanelButton: boolean;
    alwaysShowPlayerBackButton: boolean;
    alwaysShowTrackSwitchButtons: boolean;
    alwaysShowMainWindowTitlebar: boolean;
    /** A frosted bar behind the window titlebar on the player page, so its buttons read over any picture. */
    playerHeaderBlur: boolean;
    titlebarSide: 'left' | 'right';
    handleSetTitlebarSide: (side: 'left' | 'right') => void;
    hideFullscreenButton: boolean;
    useNativeMacFullscreenButton: boolean;
    useNativeMacTrafficLights: boolean;
    transparentPlayerBackground: boolean;
    enablePlayerPageNativeBlur: boolean;
    autoHidePlayerChrome: boolean;
    autoHideCursorWithPlayerChrome: boolean;
    hideCursorWhenIdle: boolean;
    showOpenPanelCloseButton: boolean;
    /** 底部胶囊展开态右侧是否显示常驻的竖向音量滑块。默认关闭，和槽位里的音量按钮并存。 */
    showPlayerVolumeSlider: boolean;
    /** 音量按钮位置：row = 与进度条同一排（右侧）；corner = 展开态右上角槽位。 */
    volumeButtonLayout: PlayerVolumeButtonLayout;
    /** 底部控制条是否启用玻璃效果：更通透的底色 + 磨砂/饱和/增亮 + 白色内发光描边。 */
    playerBottomBarGlass: boolean;
    /** 底部控制条玻璃：磨砂强度（backdrop-filter 的 blur，px）。 */
    playerBottomBarGlassBlur: number;
    /** 底部控制条玻璃：底色不透明度（0-100，深色为黑、日间为白）。 */
    playerBottomBarGlassOpacity: number;
    /** 底部控制条玻璃：高亮倍率（backdrop-filter 的 brightness）。 */
    playerBottomBarGlassBrightness: number;
    /** 底部控制条玻璃：色彩饱和（backdrop-filter 的 saturate）。 */
    playerBottomBarGlassSaturate: number;
    /** 底部控制条玻璃：白色内发光描边强度（box-shadow 最内两层白色 alpha）。 */
    playerBottomBarGlassGlow: number;
    /** 全局玻璃效果（除底部控制条外的玻璃控件：搜索、弹窗、toast 等）是否启用。 */
    globalGlassEnabled: boolean;
    /** 全局玻璃：磨砂强度（px）。 */
    globalGlassBlur: number;
    /** 全局玻璃：底色不透明度（0-100）。 */
    globalGlassOpacity: number;
    /** 全局玻璃：高亮倍率。 */
    globalGlassBrightness: number;
    /** 全局玻璃：色彩饱和。 */
    globalGlassSaturate: number;
    /** 全局玻璃：白色内发光描边强度。 */
    globalGlassGlow: number;
    /** 开屏动画：启动时是否显示 Folia 标题与波形遮罩。默认开启。 */
    showSplashAnimation: boolean;
    setTransparentPlayerBackgroundFromSystem: (enabled: boolean) => void;
    handleTogglePlayerPageNativeBlur: (enable: boolean) => void;
    handleToggleHidePlayerProgressBar: (enable: boolean) => void;
    handleToggleProgressBarChorusMarker: (enable: boolean) => void;
    handleSetPlayerBottomBarOffset: (offsetPx: number) => void;
    /** 放进一个槽位；原来的那个和它互换位置（它从另一个槽位、从浮岛来时），从池子里来的则把原来的换回池子。 */
    handleSetPlayerControlSlot: (slot: 'primary' | 'secondary', actionId: PlayerControlSlotActionId) => void;
    /** 两个槽位和浮岛一次换成这个样子（设置里的摆放编辑器）。 */
    handleSetPlayerControlLayout: (layout: PlayerControlLayout) => void;
    handleResetPlayerControlLayout: () => void;
    handleToggleHidePlayerRightPanelButton: (enable: boolean) => void;
    handleToggleAlwaysShowPlayerBackButton: (enable: boolean) => void;
    handleToggleAlwaysShowTrackSwitchButtons: (enable: boolean) => void;
    handleToggleAlwaysShowMainWindowTitlebar: (enable: boolean) => void;
    handleTogglePlayerHeaderBlur: (enable: boolean) => void;
    handleToggleHideFullscreenButton: (enable: boolean) => void;
    handleToggleNativeMacFullscreenButton: (enable: boolean) => void;
    handleToggleNativeMacTrafficLights: (enable: boolean) => void;
    handleToggleTransparentPlayerBackground: (enable: boolean) => void;
    handleWallpaperTransparentRefused: () => void;
    handleToggleAutoHidePlayerChrome: (enable: boolean) => void;
    handleToggleAutoHideCursorWithPlayerChrome: (enable: boolean) => void;
    handleToggleHideCursorWhenIdle: (enable: boolean) => void;
    handleToggleOpenPanelCloseButton: (enable: boolean) => void;
    handleTogglePlayerVolumeSlider: (enable: boolean) => void;
    handleSetVolumeButtonLayout: (layout: PlayerVolumeButtonLayout) => void;
    handleTogglePlayerBottomBarGlass: (enable: boolean) => void;
    handleSetPlayerBottomBarGlassBlur: (blurPx: number) => void;
    handleSetPlayerBottomBarGlassOpacity: (opacityPercent: number) => void;
    handleSetPlayerBottomBarGlassBrightness: (brightness: number) => void;
    handleSetPlayerBottomBarGlassSaturate: (saturate: number) => void;
    handleSetPlayerBottomBarGlassGlow: (glow: number) => void;
    handleToggleGlobalGlass: (enable: boolean) => void;
    handleToggleShowSplashAnimation: (enable: boolean) => void;
    handleSetGlobalGlassBlur: (blurPx: number) => void;
    handleSetGlobalGlassOpacity: (opacityPercent: number) => void;
    handleSetGlobalGlassBrightness: (brightness: number) => void;
    handleSetGlobalGlassSaturate: (saturate: number) => void;
    handleSetGlobalGlassGlow: (glow: number) => void;
    /** 把底部控制条玻璃参数全部恢复为默认配方（blur 12px / 透明 10% / 高亮 1.16 / 饱和 1.8 / 描边 0.16）。 */
    handleResetPlayerBottomBarGlass: () => void;
    /** 把全局玻璃参数全部恢复为默认配方。 */
    handleResetGlobalGlass: () => void;
};

export const usePlayerChromeSettingsStore = sharedModuleState('folia.store.src/stores/usePlayerChromeSettingsStore.ts#usePlayerChromeSettingsStore', () => create<PlayerChromeSettingsState>((set, get) => ({
    hidePlayerProgressBar: getStoredBoolean('hide_player_progress_bar', false),
    progressBarChorusMarker: getStoredBoolean('progress_bar_chorus_marker', true),
    playerBottomBarOffset: readStoredPlayerBottomBarOffset(),
    playerControlSlotPrimary: initialSlotPrimary,
    playerControlSlotSecondary: initialSlotSecondary,
    playerCapsuleIsland: readStoredCapsuleIsland([initialSlotPrimary, initialSlotSecondary]),
    hidePlayerRightPanelButton: getStoredBoolean('hide_player_right_panel_button', false),
    alwaysShowPlayerBackButton: getStoredBoolean('always_show_player_back_button', false),
    alwaysShowTrackSwitchButtons: getStoredBoolean('always_show_track_switch_buttons', false),
    alwaysShowMainWindowTitlebar: getStoredBoolean('always_show_main_window_titlebar', false),
    playerHeaderBlur: getStoredBoolean('player_header_blur', false),
    titlebarSide: readTitlebarSide(),
    handleSetTitlebarSide: (side) => {
        setStoredString('window_titlebar_side', side);
        set({ titlebarSide: side });
    },
    hideFullscreenButton: getStoredBoolean('hide_fullscreen_button', false),
    useNativeMacFullscreenButton: getStoredBoolean('use_native_mac_fullscreen_button', false),
    useNativeMacTrafficLights: getStoredBoolean('use_native_mac_traffic_lights', false),
    transparentPlayerBackground: getStoredBoolean('transparent_player_background', false),
    // A stored "on" from a system that cannot draw it (e.g. a profile carried over to Windows 10) reads as off.
    enablePlayerPageNativeBlur: NATIVE_BLUR_SUPPORTED && getStoredBoolean('enable_player_page_native_blur', false),
    autoHidePlayerChrome: getStoredBoolean('auto_hide_player_chrome', false),
    // Rides the chrome auto-hide clock rather than owning one: the cursor goes away with the
    // controls it would have clicked. Opt-out, so auto-hide can keep the pointer if wanted.
    autoHideCursorWithPlayerChrome: getStoredBoolean('auto_hide_cursor_with_player_chrome', true),
    hideCursorWhenIdle: getStoredBoolean('hide_cursor_when_idle', false),
    showOpenPanelCloseButton: getStoredBoolean('show_open_panel_close_button', true),
    showPlayerVolumeSlider: getStoredBoolean('show_player_volume_slider', false),
    volumeButtonLayout: readStoredVolumeButtonLayout(),
    playerBottomBarGlass: getStoredBoolean(PLAYER_BOTTOM_BAR_GLASS_STORAGE_KEY, false),
    playerBottomBarGlassBlur: readStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BLUR_STORAGE_KEY, DEFAULT_GLASS_BLUR_PX, GLASS_BLUR_MIN_PX, GLASS_BLUR_MAX_PX),
    playerBottomBarGlassOpacity: readStoredNumber(PLAYER_BOTTOM_BAR_GLASS_OPACITY_STORAGE_KEY, DEFAULT_GLASS_OPACITY_PERCENT, GLASS_OPACITY_MIN_PERCENT, GLASS_OPACITY_MAX_PERCENT),
    playerBottomBarGlassBrightness: readStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BRIGHTNESS_STORAGE_KEY, DEFAULT_GLASS_BRIGHTNESS, GLASS_BRIGHTNESS_MIN, GLASS_BRIGHTNESS_MAX),
    playerBottomBarGlassSaturate: readStoredNumber(PLAYER_BOTTOM_BAR_GLASS_SATURATE_STORAGE_KEY, DEFAULT_GLASS_SATURATE, GLASS_SATURATE_MIN, GLASS_SATURATE_MAX),
    playerBottomBarGlassGlow: readStoredNumber(PLAYER_BOTTOM_BAR_GLASS_GLOW_STORAGE_KEY, DEFAULT_GLASS_GLOW, GLASS_GLOW_MIN, GLASS_GLOW_MAX),
    globalGlassEnabled: readStoredGlobalGlassEnabled(),
    globalGlassBlur: readStoredNumber(GLOBAL_GLASS_BLUR_STORAGE_KEY, DEFAULT_GLASS_BLUR_PX, GLASS_BLUR_MIN_PX, GLASS_BLUR_MAX_PX),
    globalGlassOpacity: readStoredNumber(GLOBAL_GLASS_OPACITY_STORAGE_KEY, DEFAULT_GLASS_OPACITY_PERCENT, GLASS_OPACITY_MIN_PERCENT, GLASS_OPACITY_MAX_PERCENT),
    globalGlassBrightness: readStoredNumber(GLOBAL_GLASS_BRIGHTNESS_STORAGE_KEY, DEFAULT_GLASS_BRIGHTNESS, GLASS_BRIGHTNESS_MIN, GLASS_BRIGHTNESS_MAX),
    globalGlassSaturate: readStoredNumber(GLOBAL_GLASS_SATURATE_STORAGE_KEY, DEFAULT_GLASS_SATURATE, GLASS_SATURATE_MIN, GLASS_SATURATE_MAX),
    globalGlassGlow: readStoredNumber(GLOBAL_GLASS_GLOW_STORAGE_KEY, DEFAULT_GLASS_GLOW, GLASS_GLOW_MIN, GLASS_GLOW_MAX),
    showSplashAnimation: getStoredBoolean(SHOW_SPLASH_ANIMATION_STORAGE_KEY, true),
    setTransparentPlayerBackgroundFromSystem: (enabled) => {
        setStoredBoolean('transparent_player_background', enabled);
        set({ transparentPlayerBackground: enabled });
    },
    handleTogglePlayerPageNativeBlur: (enable) => {
        if (enable && !NATIVE_BLUR_SUPPORTED) return;
        setStoredBoolean('enable_player_page_native_blur', enable);
        set({ enablePlayerPageNativeBlur: enable });
        if (window.electron?.saveSettings) {
            void window.electron.saveSettings('enable_player_page_native_blur', enable);
        }
    },
    handleToggleAutoHidePlayerChrome: (enabled: boolean) => {
        localStorage.setItem('auto_hide_player_chrome', enabled ? 'true' : 'false');
        set({ autoHidePlayerChrome: enabled });
    },
    handleToggleAutoHideCursorWithPlayerChrome: (enable) => {
        setStoredBoolean('auto_hide_cursor_with_player_chrome', enable);
        set({ autoHideCursorWithPlayerChrome: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'cursorAutoHideOn' : 'cursorAutoHideOff')),
            channel: 'setting:auto_hide_cursor_with_player_chrome',
        });
    },
    handleToggleHideCursorWhenIdle: (enable) => {
        setStoredBoolean('hide_cursor_when_idle', enable);
        set({ hideCursorWhenIdle: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'cursorIdleHideOn' : 'cursorIdleHideOff')),
            channel: 'setting:hide_cursor_when_idle',
        });
    },
    handleToggleHidePlayerProgressBar: (enable) => {
        setStoredBoolean('hide_player_progress_bar', enable);
        set({ hidePlayerProgressBar: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'progressBarHidden' : 'progressBarShown')),
            channel: 'setting:hide_player_progress_bar',
        });
    },
    handleToggleProgressBarChorusMarker: (enable) => {
        setStoredBoolean('progress_bar_chorus_marker', enable);
        set({ progressBarChorusMarker: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'progressBarChorusMarkerOn' : 'progressBarChorusMarkerOff')),
            channel: 'setting:progress_bar_chorus_marker',
        });
    },
    handleSetPlayerBottomBarOffset: (offsetPx) => {
        const next = Number.isFinite(offsetPx)
            ? Math.max(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, Math.round(offsetPx))
            : PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
        if (typeof window !== 'undefined') {
            localStorage.setItem(PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY, String(next));
        }
        set({ playerBottomBarOffset: next });
    },
    handleSetPlayerControlSlot: (slot, actionId) => {
        if (!isPlayerControlSlotActionId(actionId)) {
            return;
        }
        const state = get();
        const next = placePlayerControl({
            primary: state.playerControlSlotPrimary,
            secondary: state.playerControlSlotSecondary,
            island: state.playerCapsuleIsland,
        }, actionId, { kind: 'slot', slot });
        if (next) {
            get().handleSetPlayerControlLayout(next);
        }
    },
    handleSetPlayerControlLayout: (layout) => {
        if (!isPlayerControlSlotActionId(layout.primary) || !isPlayerControlSlotActionId(layout.secondary)
            // 两侧都选「隐藏」是合法的：相等只在两个真实动作时才算冲突。
            || (layout.primary === layout.secondary && layout.primary !== 'hidden')) {
            return;
        }
        const next: PlayerControlLayout = {
            primary: layout.primary,
            secondary: layout.secondary,
            island: normalizeCapsuleIsland(layout.island, [layout.primary, layout.secondary]),
        };
        writeStoredPlayerControlLayout(next);
        set({
            playerControlSlotPrimary: next.primary,
            playerControlSlotSecondary: next.secondary,
            playerCapsuleIsland: next.island,
        });
    },
    handleResetPlayerControlLayout: () => {
        get().handleSetPlayerControlLayout({
            primary: DEFAULT_PLAYER_CONTROL_SLOT_PRIMARY,
            secondary: DEFAULT_PLAYER_CONTROL_SLOT_SECONDARY,
            island: DEFAULT_CAPSULE_ISLAND,
        });
    },
    handleToggleAlwaysShowPlayerBackButton: (enable) => {
        setStoredBoolean('always_show_player_back_button', enable);
        set({ alwaysShowPlayerBackButton: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'playerBackButtonAlwaysShown' : 'playerBackButtonAutoHidden')),
            channel: 'setting:always_show_player_back_button',
        });
    },
    handleToggleAlwaysShowTrackSwitchButtons: (enable) => {
        setStoredBoolean('always_show_track_switch_buttons', enable);
        set({ alwaysShowTrackSwitchButtons: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'trackSwitchButtonsAlwaysShown' : 'trackSwitchButtonsAutoHidden')),
            channel: 'setting:always_show_track_switch_buttons',
        });
    },
    handleToggleAlwaysShowMainWindowTitlebar: (enable) => {
        setStoredBoolean('always_show_main_window_titlebar', enable);
        set({ alwaysShowMainWindowTitlebar: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'mainWindowTitlebarAlwaysShown' : 'mainWindowTitlebarAutoHidden')),
            channel: 'setting:always_show_main_window_titlebar',
        });
    },
    handleTogglePlayerHeaderBlur: (enable) => {
        setStoredBoolean('player_header_blur', enable);
        set({ playerHeaderBlur: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'playerHeaderBlurOn' : 'playerHeaderBlurOff')),
            channel: 'setting:player_header_blur',
        });
    },
    handleToggleHideFullscreenButton: (enable) => {
        setStoredBoolean('hide_fullscreen_button', enable);
        set({ hideFullscreenButton: enable });
    },
    handleToggleNativeMacFullscreenButton: (enable) => {
        setStoredBoolean('use_native_mac_fullscreen_button', enable);
        set({ useNativeMacFullscreenButton: enable });
    },
    handleToggleNativeMacTrafficLights: (enable) => {
        setStoredBoolean('use_native_mac_traffic_lights', enable);
        set({ useNativeMacTrafficLights: enable });
        // The titlebar style is a window-creation option: the switch lands in the main process
        // store and the new value is read the next time the main window is built.
        if (window.electron?.saveSettings) {
            void window.electron.saveSettings('USE_NATIVE_MAC_TRAFFIC_LIGHTS', enable);
        }
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.restartToApplyWindowChrome'),
            channel: 'setting:use_native_mac_traffic_lights',
        });
    },
    handleToggleHidePlayerRightPanelButton: (enable) => {
        setStoredBoolean('hide_player_right_panel_button', enable);
        set({ hidePlayerRightPanelButton: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'rightBtnHidden' : 'rightBtnShown')),
            channel: 'setting:hide_player_right_panel_button',
        });
    },
    handleToggleTransparentPlayerBackground: (enable) => {
        setStoredBoolean('transparent_player_background', enable);
        set({ transparentPlayerBackground: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'transparentBgOn' : 'transparentBgOff')),
            channel: 'setting:transparent_player_background',
        });
    },
    // Main-process guard fired the refusal (classic Windows wallpaper mode cannot present a
    // transparent wallpaper window): surface why the toggle did not take effect.
    handleWallpaperTransparentRefused: () => {
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.transparentBgWallpaperUnsupported'),
            channel: 'setting:transparent_player_background',
        });
    },
    handleToggleOpenPanelCloseButton: (enable) => {
        setStoredBoolean('show_open_panel_close_button', enable);
        set({ showOpenPanelCloseButton: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'panelCloseBtnShown' : 'panelCloseBtnHidden')),
            channel: 'setting:show_open_panel_close_button',
        });
    },
    handleTogglePlayerVolumeSlider: (enable) => {
        setStoredBoolean('show_player_volume_slider', enable);
        set({ showPlayerVolumeSlider: enable });
    },
    handleSetVolumeButtonLayout: (layout) => {
        if (!isPlayerVolumeButtonLayout(layout)) {
            return;
        }
        if (typeof window !== 'undefined') {
            localStorage.setItem(PLAYER_VOLUME_BUTTON_LAYOUT_STORAGE_KEY, layout);
        }
        set({ volumeButtonLayout: layout });
    },
    handleTogglePlayerBottomBarGlass: (enable) => {
        setStoredBoolean(PLAYER_BOTTOM_BAR_GLASS_STORAGE_KEY, enable);
        set({ playerBottomBarGlass: enable });
    },
    handleSetPlayerBottomBarGlassBlur: (blurPx) => {
        const next = Math.min(GLASS_BLUR_MAX_PX, Math.max(GLASS_BLUR_MIN_PX, blurPx));
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BLUR_STORAGE_KEY, next);
        set({ playerBottomBarGlassBlur: next });
    },
    handleSetPlayerBottomBarGlassOpacity: (opacityPercent) => {
        const next = Math.min(GLASS_OPACITY_MAX_PERCENT, Math.max(GLASS_OPACITY_MIN_PERCENT, opacityPercent));
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_OPACITY_STORAGE_KEY, next);
        set({ playerBottomBarGlassOpacity: next });
    },
    handleSetPlayerBottomBarGlassBrightness: (brightness) => {
        const next = Math.min(GLASS_BRIGHTNESS_MAX, Math.max(GLASS_BRIGHTNESS_MIN, brightness));
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BRIGHTNESS_STORAGE_KEY, next);
        set({ playerBottomBarGlassBrightness: next });
    },
    handleSetPlayerBottomBarGlassSaturate: (saturate) => {
        const next = Math.min(GLASS_SATURATE_MAX, Math.max(GLASS_SATURATE_MIN, saturate));
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_SATURATE_STORAGE_KEY, next);
        set({ playerBottomBarGlassSaturate: next });
    },
    handleSetPlayerBottomBarGlassGlow: (glow) => {
        const next = Math.min(GLASS_GLOW_MAX, Math.max(GLASS_GLOW_MIN, glow));
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_GLOW_STORAGE_KEY, next);
        set({ playerBottomBarGlassGlow: next });
    },
    handleToggleGlobalGlass: (enable) => {
        setStoredBoolean(GLOBAL_GLASS_ENABLED_STORAGE_KEY, enable);
        set({ globalGlassEnabled: enable });
    },
    handleToggleShowSplashAnimation: (enable) => {
        setStoredBoolean(SHOW_SPLASH_ANIMATION_STORAGE_KEY, enable);
        set({ showSplashAnimation: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'splashAnimationOn' : 'splashAnimationOff')),
        });
    },
    handleSetGlobalGlassBlur: (blurPx) => {
        const next = Math.min(GLASS_BLUR_MAX_PX, Math.max(GLASS_BLUR_MIN_PX, blurPx));
        writeStoredNumber(GLOBAL_GLASS_BLUR_STORAGE_KEY, next);
        set({ globalGlassBlur: next });
    },
    handleSetGlobalGlassOpacity: (opacityPercent) => {
        const next = Math.min(GLASS_OPACITY_MAX_PERCENT, Math.max(GLASS_OPACITY_MIN_PERCENT, opacityPercent));
        writeStoredNumber(GLOBAL_GLASS_OPACITY_STORAGE_KEY, next);
        set({ globalGlassOpacity: next });
    },
    handleSetGlobalGlassBrightness: (brightness) => {
        const next = Math.min(GLASS_BRIGHTNESS_MAX, Math.max(GLASS_BRIGHTNESS_MIN, brightness));
        writeStoredNumber(GLOBAL_GLASS_BRIGHTNESS_STORAGE_KEY, next);
        set({ globalGlassBrightness: next });
    },
    handleSetGlobalGlassSaturate: (saturate) => {
        const next = Math.min(GLASS_SATURATE_MAX, Math.max(GLASS_SATURATE_MIN, saturate));
        writeStoredNumber(GLOBAL_GLASS_SATURATE_STORAGE_KEY, next);
        set({ globalGlassSaturate: next });
    },
    handleSetGlobalGlassGlow: (glow) => {
        const next = Math.min(GLASS_GLOW_MAX, Math.max(GLASS_GLOW_MIN, glow));
        writeStoredNumber(GLOBAL_GLASS_GLOW_STORAGE_KEY, next);
        set({ globalGlassGlow: next });
    },
    handleResetPlayerBottomBarGlass: () => {
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BLUR_STORAGE_KEY, DEFAULT_GLASS_BLUR_PX);
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_OPACITY_STORAGE_KEY, DEFAULT_GLASS_OPACITY_PERCENT);
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_BRIGHTNESS_STORAGE_KEY, DEFAULT_GLASS_BRIGHTNESS);
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_SATURATE_STORAGE_KEY, DEFAULT_GLASS_SATURATE);
        writeStoredNumber(PLAYER_BOTTOM_BAR_GLASS_GLOW_STORAGE_KEY, DEFAULT_GLASS_GLOW);
        set({
            playerBottomBarGlassBlur: DEFAULT_GLASS_BLUR_PX,
            playerBottomBarGlassOpacity: DEFAULT_GLASS_OPACITY_PERCENT,
            playerBottomBarGlassBrightness: DEFAULT_GLASS_BRIGHTNESS,
            playerBottomBarGlassSaturate: DEFAULT_GLASS_SATURATE,
            playerBottomBarGlassGlow: DEFAULT_GLASS_GLOW,
        });
    },
    handleResetGlobalGlass: () => {
        writeStoredNumber(GLOBAL_GLASS_BLUR_STORAGE_KEY, DEFAULT_GLASS_BLUR_PX);
        writeStoredNumber(GLOBAL_GLASS_OPACITY_STORAGE_KEY, DEFAULT_GLASS_OPACITY_PERCENT);
        writeStoredNumber(GLOBAL_GLASS_BRIGHTNESS_STORAGE_KEY, DEFAULT_GLASS_BRIGHTNESS);
        writeStoredNumber(GLOBAL_GLASS_SATURATE_STORAGE_KEY, DEFAULT_GLASS_SATURATE);
        writeStoredNumber(GLOBAL_GLASS_GLOW_STORAGE_KEY, DEFAULT_GLASS_GLOW);
        set({
            globalGlassBlur: DEFAULT_GLASS_BLUR_PX,
            globalGlassOpacity: DEFAULT_GLASS_OPACITY_PERCENT,
            globalGlassBrightness: DEFAULT_GLASS_BRIGHTNESS,
            globalGlassSaturate: DEFAULT_GLASS_SATURATE,
            globalGlassGlow: DEFAULT_GLASS_GLOW,
        });
    },
})));

/**
 * The PlayerChromeSettings half of the former settings snapshot, for the surfaces that
 * legitimately edit this whole domain at once. Ordinary consumers select one field instead.
 */
export const selectPlayerChromeSettingsSnapshot = (state: PlayerChromeSettingsState) => ({
    hidePlayerProgressBar: state.hidePlayerProgressBar,
    progressBarChorusMarker: state.progressBarChorusMarker,
    playerBottomBarOffset: state.playerBottomBarOffset,
    playerControlSlotPrimary: state.playerControlSlotPrimary,
    playerControlSlotSecondary: state.playerControlSlotSecondary,
    playerCapsuleIsland: state.playerCapsuleIsland,
    hidePlayerRightPanelButton: state.hidePlayerRightPanelButton,
    alwaysShowPlayerBackButton: state.alwaysShowPlayerBackButton,
    alwaysShowTrackSwitchButtons: state.alwaysShowTrackSwitchButtons,
    alwaysShowMainWindowTitlebar: state.alwaysShowMainWindowTitlebar,
    playerHeaderBlur: state.playerHeaderBlur,
    titlebarSide: state.titlebarSide,
    handleSetTitlebarSide: state.handleSetTitlebarSide,
    hideFullscreenButton: state.hideFullscreenButton,
    useNativeMacFullscreenButton: state.useNativeMacFullscreenButton,
    useNativeMacTrafficLights: state.useNativeMacTrafficLights,
    handleToggleNativeMacTrafficLights: state.handleToggleNativeMacTrafficLights,
    transparentPlayerBackground: state.transparentPlayerBackground,
    enablePlayerPageNativeBlur: state.enablePlayerPageNativeBlur,
    autoHidePlayerChrome: state.autoHidePlayerChrome,
    autoHideCursorWithPlayerChrome: state.autoHideCursorWithPlayerChrome,
    hideCursorWhenIdle: state.hideCursorWhenIdle,
    showOpenPanelCloseButton: state.showOpenPanelCloseButton,
    showPlayerVolumeSlider: state.showPlayerVolumeSlider,
    volumeButtonLayout: state.volumeButtonLayout,
    playerBottomBarGlass: state.playerBottomBarGlass,
    playerBottomBarGlassBlur: state.playerBottomBarGlassBlur,
    playerBottomBarGlassOpacity: state.playerBottomBarGlassOpacity,
    playerBottomBarGlassBrightness: state.playerBottomBarGlassBrightness,
    playerBottomBarGlassSaturate: state.playerBottomBarGlassSaturate,
    playerBottomBarGlassGlow: state.playerBottomBarGlassGlow,
    globalGlassEnabled: state.globalGlassEnabled,
    globalGlassBlur: state.globalGlassBlur,
    globalGlassOpacity: state.globalGlassOpacity,
    globalGlassBrightness: state.globalGlassBrightness,
    globalGlassSaturate: state.globalGlassSaturate,
    globalGlassGlow: state.globalGlassGlow,
    showSplashAnimation: state.showSplashAnimation,
    handleToggleHidePlayerProgressBar: state.handleToggleHidePlayerProgressBar,
    handleToggleProgressBarChorusMarker: state.handleToggleProgressBarChorusMarker,
    handleSetPlayerBottomBarOffset: state.handleSetPlayerBottomBarOffset,
    handleSetPlayerControlSlot: state.handleSetPlayerControlSlot,
    handleSetPlayerControlLayout: state.handleSetPlayerControlLayout,
    handleResetPlayerControlLayout: state.handleResetPlayerControlLayout,
    handleToggleHidePlayerRightPanelButton: state.handleToggleHidePlayerRightPanelButton,
    handleToggleAlwaysShowPlayerBackButton: state.handleToggleAlwaysShowPlayerBackButton,
    handleToggleAlwaysShowTrackSwitchButtons: state.handleToggleAlwaysShowTrackSwitchButtons,
    handleToggleAlwaysShowMainWindowTitlebar: state.handleToggleAlwaysShowMainWindowTitlebar,
    handleTogglePlayerHeaderBlur: state.handleTogglePlayerHeaderBlur,
    handleToggleHideFullscreenButton: state.handleToggleHideFullscreenButton,
    handleToggleNativeMacFullscreenButton: state.handleToggleNativeMacFullscreenButton,
    handleToggleTransparentPlayerBackground: state.handleToggleTransparentPlayerBackground,
    setTransparentPlayerBackgroundFromSystem: state.setTransparentPlayerBackgroundFromSystem,
    handleTogglePlayerPageNativeBlur: state.handleTogglePlayerPageNativeBlur,
    handleToggleAutoHidePlayerChrome: state.handleToggleAutoHidePlayerChrome,
    handleToggleAutoHideCursorWithPlayerChrome: state.handleToggleAutoHideCursorWithPlayerChrome,
    handleToggleHideCursorWhenIdle: state.handleToggleHideCursorWhenIdle,
    handleToggleOpenPanelCloseButton: state.handleToggleOpenPanelCloseButton,
    handleTogglePlayerVolumeSlider: state.handleTogglePlayerVolumeSlider,
    handleSetVolumeButtonLayout: state.handleSetVolumeButtonLayout,
    handleTogglePlayerBottomBarGlass: state.handleTogglePlayerBottomBarGlass,
    handleSetPlayerBottomBarGlassBlur: state.handleSetPlayerBottomBarGlassBlur,
    handleSetPlayerBottomBarGlassOpacity: state.handleSetPlayerBottomBarGlassOpacity,
    handleSetPlayerBottomBarGlassBrightness: state.handleSetPlayerBottomBarGlassBrightness,
    handleSetPlayerBottomBarGlassSaturate: state.handleSetPlayerBottomBarGlassSaturate,
    handleSetPlayerBottomBarGlassGlow: state.handleSetPlayerBottomBarGlassGlow,
    handleToggleGlobalGlass: state.handleToggleGlobalGlass,
    handleToggleShowSplashAnimation: state.handleToggleShowSplashAnimation,
    handleSetGlobalGlassBlur: state.handleSetGlobalGlassBlur,
    handleSetGlobalGlassOpacity: state.handleSetGlobalGlassOpacity,
    handleSetGlobalGlassBrightness: state.handleSetGlobalGlassBrightness,
    handleSetGlobalGlassSaturate: state.handleSetGlobalGlassSaturate,
    handleSetGlobalGlassGlow: state.handleSetGlobalGlassGlow,
    handleWallpaperTransparentRefused: state.handleWallpaperTransparentRefused,
});
