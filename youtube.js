import { readFile, writeFile } from 'node:fs/promises';
import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';

const FILE = process.env.YOUTUBE_FILE || './youtube.json';
const API = 'https://www.googleapis.com/youtube/v3/';

async function load() {
    try {
        return JSON.parse(await readFile(FILE, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
}

const save = (data) => writeFile(FILE, JSON.stringify(data, null, 2));

async function api(path, params) {
    const query = new URLSearchParams({ ...params, key: process.env.YOUTUBE_API_KEY });
    const res = await fetch(`${API}${path}?${query}`);
    if (!res.ok) throw new Error(`YouTube API ${path}: ${res.status}`);
    return res.json();
}

export async function checkStreams(client) {
    const data = await load();
    for (const [guildId, cfg] of Object.entries(data)) {
        try {
            const list = await api('playlistItems', {
                part: 'contentDetails', playlistId: 'UU' + cfg.yt.slice(2), maxResults: '50',
            });
            const ids = (list.items || []).map((i) => i.contentDetails.videoId);
            if (!ids.length) continue;

            const videos = await api('videos', { part: 'snippet', id: ids.join(',') });
            for (const v of videos.items) {
                const s = v.snippet;
                const text = `${s.title} ${s.description}`.toLowerCase();
                if (s.liveBroadcastContent !== 'live' || !text.includes(cfg.keyword)) continue;
                if (cfg.posted.includes(v.id)) continue;

                const channel = await client.channels.fetch(cfg.postIn);
                await channel.send(`🔴 **${s.channelTitle}** live hai!\nhttps://youtu.be/${v.id}`);

                // Dobara load karo taaki beech mein hua /youtube change na mite
                const latest = await load();
                if (latest[guildId]) {
                    cfg.posted = [...cfg.posted, v.id].slice(-100);
                    latest[guildId].posted = cfg.posted;
                    await save(latest);
                }
            }
        } catch (error) {
            console.error('YouTube check error:', error.message);
        }
    }
}

export default {
    category: 'Utility',
    data: new SlashCommandBuilder()
        .setName('youtube')
        .setDescription('YouTube live stream auto-post')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((sub) => sub
            .setName('set')
            .setDescription('YouTube channel set karo')
            .addStringOption((o) => o.setName('handle').setDescription('Jaise @OwlMC').setRequired(true))
            .addChannelOption((o) => o.setName('post_in').setDescription('Link kahan post ho')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
            .addStringOption((o) => o.setName('keyword').setDescription('Title mein ye word ho (default owlmc)')))
        .addSubcommand((sub) => sub.setName('remove').setDescription('Auto-post band karo')),

    async execute(interaction) {
        if (!interaction.deferred && !interaction.replied) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        }
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            return interaction.editReply('Iske liye Manage Server permission chahiye.');
        }

        try {
            if (interaction.options.getSubcommand() === 'remove') {
                const data = await load();
                delete data[interaction.guildId];
                await save(data);
                return interaction.editReply('Auto-post band kar diya.');
            }

            const handle = interaction.options.getString('handle');
            const res = await api('channels', { part: 'snippet', forHandle: handle });
            if (!res.items?.length) return interaction.editReply('Channel nahi mila. @handle check karo.');

            const data = await load();
            const postIn = interaction.options.getChannel('post_in');
            data[interaction.guildId] = {
                yt: res.items[0].id,
                postIn: postIn.id,
                keyword: (interaction.options.getString('keyword') || 'owlmc').toLowerCase(),
                posted: [],
            };
            await save(data);
            return interaction.editReply(`Ho gaya! **${res.items[0].snippet.title}** ki streams <#${postIn.id}> mein aayengi.`);
        } catch (error) {
            console.error('YouTube command error:', error.message);
            return interaction.editReply('Error aaya. Railway logs check karo.');
        }
    },
};
