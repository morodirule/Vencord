/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MoreleCordDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { chooseFile } from "@utils/web";
import { Channel } from "@vencord/discord-types";
import { Menu, React, RestAPI, showToast } from "@webpack/common";

const logger = new Logger("VoiceHangout");

interface VoiceHangout {
    banner_hash: string;
    banner_source_user_id: string;
}

type VoiceChannelProps = {
    channel?: Channel & { voiceHangout?: VoiceHangout | null; guild_id?: string; } & { isGuildVoice?: () => boolean; };
    guild?: { id: string; };
};

function isVoiceChannel(channel: VoiceChannelProps["channel"]): boolean {
    if (!channel) return false;
    try {
        if (typeof channel.isGuildVoice === "function" && channel.isGuildVoice()) return true;
    } catch { /* ignore */ }
    return channel.type === 2;
}

function getBannerUrl(channelId: string, hash: string): string {
    const ext = hash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/voice-hangouts/${channelId}/${hash}.${ext}?size=1024`;
}

function getBannerUrlFallback(channelId: string, hash: string): string {
    const ext = hash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/channel-banners/${channelId}/${hash}.${ext}?size=1024`;
}

function fileToDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") resolve(reader.result);
            else reject(new Error("Could not read file."));
        };
        reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
        reader.readAsDataURL(file);
    });
}

async function setBanner(channelId: string, dataUrl: string | null): Promise<void> {
    if (dataUrl === null) {
        try {
            await RestAPI.del({ url: `/channels/${channelId}/voice-hangout` });
            return;
        } catch (err) {
            logger.warn(`DELETE voice-hangout failed for ${channelId}`, err);
            throw err;
        }
    }
    try {
        await RestAPI.post({
            url: `/channels/${channelId}/voice-hangout`,
            body: { banner: dataUrl }
        });
        logger.info(`VoiceHangout success: POST /channels/${channelId}/voice-hangout`);
        return;
    } catch (err) {
        logger.warn(`POST voice-hangout failed for ${channelId}`, err);
        throw err;
    }
}

async function probeRoutes(channelId: string, guildId?: string): Promise<void> {
    const urls = [
        `/channels/${channelId}/voice-hangout`,
        `/voice-hangouts/${channelId}`,
        ...(guildId ? [`/guilds/${guildId}/voice-hangout/recent-images`] : [])
    ];
    for (const url of urls) {
        for (const method of ["get", "post", "put", "patch", "del"] as const) {
            try {
                if (method === "get") await RestAPI.get({ url });
                else if (method === "post") await RestAPI.post({ url, body: {} });
                else if (method === "put") await RestAPI.put({ url, body: {} });
                else if (method === "patch") await RestAPI.patch({ url, body: {} });
                else await RestAPI.del({ url });
                logger.info(`PROBE ${method.toUpperCase()} ${url} -> OK`);
            } catch (err) {
                const status = err && typeof err === "object" && "status" in err ? (err as { status: number; }).status : "?";
                const body = err && typeof err === "object" && "body" in err ? JSON.stringify((err as { body: unknown; }).body) : String(err);
                logger.warn(`PROBE ${method.toUpperCase()} ${url} -> ${status} ${body.slice(0, 300)}`);
            }
        }
    }
    showToast({ text: "Probe done. Open console (Ctrl+Shift+I) and copy VoiceHangout logs." });
}

async function handleSet(channelId: string): Promise<void> {
    const file = await chooseFile("image/png,image/jpeg,image/gif,image/webp");
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
        showToast({ text: "Image is too large. Pick a file under 8 MB.", variant: "critical" });
        return;
    }
    try {
        const dataUrl = await fileToDataUrl(file);
        await setBanner(channelId, dataUrl);
        showToast({ text: "Voice hangout banner updated." });
    } catch (err) {
        logger.error("Failed to set voice hangout banner", err);
        const body = err && typeof err === "object" && "body" in err ? (err as { body?: { message?: string; code?: number; }; }).body : undefined;
        const status = err && typeof err === "object" && "status" in err ? (err as { status: number; }).status : 0;
        if (status === 403 || body?.code === 50001) {
            showToast({ text: "Missing Access. Need Manage Channels and server hangout feature.", variant: "critical" });
        } else if (body?.message) {
            showToast({ text: `Could not set banner: ${body.message}`, variant: "critical" });
        } else {
            showToast({ text: "Could not set banner. Check console (Ctrl+Shift+I).", variant: "critical" });
        }
    }
}

async function handleClear(channelId: string): Promise<void> {
    try {
        await setBanner(channelId, null);
        showToast({ text: "Voice hangout banner cleared." });
    } catch (err) {
        logger.error("Failed to clear voice hangout banner", err);
        showToast({ text: "Could not clear banner. Server rejected the request.", variant: "critical" });
    }
}

const channelContextPatch = (children: Array<React.ReactElement | null>, props: VoiceChannelProps) => {
    const channel = props?.channel;
    if (!isVoiceChannel(channel)) return;
    if (!channel) return;
    const guildId = channel.guild_id ?? props?.guild?.id;
    const hangout = channel.voiceHangout ?? null;
    const url = hangout ? getBannerUrl(channel.id, hangout.banner_hash) : null;
    const fallbackUrl = hangout ? getBannerUrlFallback(channel.id, hangout.banner_hash) : null;

    children.push(
        <Menu.MenuItem
            id="voice-hangout-banner"
            key="voice-hangout-banner"
            label="Voice Hangout Banner"
        >
            <Menu.MenuItem
                id="voice-hangout-set"
                key="voice-hangout-set"
                label="Set Banner..."
                action={() => void handleSet(channel.id)}
            />
            {url && fallbackUrl && (
                <>
                    <Menu.MenuItem
                        id="voice-hangout-open"
                        key="voice-hangout-open"
                        label="Open Banner"
                        action={() => window.open(url, "_blank")}
                    />
                    <Menu.MenuItem
                        id="voice-hangout-open-fallback"
                        key="voice-hangout-open-fallback"
                        label="Open Banner (fallback CDN)"
                        action={() => window.open(fallbackUrl, "_blank")}
                    />
                </>
            )}
            {url && (
                <Menu.MenuItem
                    id="voice-hangout-copy"
                    key="voice-hangout-copy"
                    label="Copy Banner URL"
                    action={() => copyWithToast(url, "Banner URL copied.")}
                />
            )}
            {hangout && (
                <Menu.MenuItem
                    id="voice-hangout-clear"
                    key="voice-hangout-clear"
                    label="Clear Banner"
                    color="danger"
                    action={() => void handleClear(channel.id)}
                />
            )}
            <Menu.MenuItem
                id="voice-hangout-probe"
                key="voice-hangout-probe"
                label="Debug Probe Routes"
                action={() => void probeRoutes(channel.id, guildId)}
            />
        </Menu.MenuItem>
    );
};

export default definePlugin({
    name: "VoiceHangout",
    description: "Set a GIF or image as a voice channel Hang banner from the channel right-click menu.",
    authors: [MoreleCordDevs.Morodirule],
    tags: ["Voice", "Utility"],
    contextMenus: {
        "channel-context": channelContextPatch
    }
});
