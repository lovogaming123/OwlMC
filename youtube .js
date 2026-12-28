import { readFile, writeFile } from 'node:fs/promises';
import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';

const FILE = process.env.YOUTUBE_FILE || './youtube.json';
async function load() {
    try {
        return JSON.parse(await readFile(FILE, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
}

const save = (data) => writeFile(FILE, JSON.stringify(data, null, 2));

async function getPage(handle, path = '') {
    const res = await fetch(`https://www.youtube.com/@${encodeURIComponent(handle)}${path}`, {
        headers: { 'Accept-Language': 'en-US,en', Cookie: 'SOCS=CAI' },
        signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`YouTube page: ${res.status}`);
    return res.text();
}

const meta = (html, name) =>
    html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1] || '';

export async function checkStreams(client) {
    const data = await load();
    for (const [guildId, cfg] of Object.entries(data)) {
        try {
            if (!cfg.handle) continue;
            const html = await getPage(cfg.handle, '/live');
            if (!html || !html.includes('"isLiveNow":true')) continue;

            const id = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1];
            const text = `${meta(html, 'og:title')} ${meta(html, 'og:description')}`.toLowerCase();
            if (!id || !text.includes(cfg.keyword) || cfg.posted.includes(id)) continue;

            const channel = await client.channels.fetch(cfg.postIn);
            await channel.send({
                content: `@everyone 🔴 **@${cfg.handle}** live hai!\nhttps://youtu.be/${id}`,
                allowedMentions: { parse: ['everyone'] },
            });

            const latest = await load();
            if (latest[guildId]) {
                latest[guildId].posted = [...cfg.posted, id].slice(-100);
                await save(latest);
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

            const handle = interaction.options.getString('handle').trim().replace(/^@/, '');
            if (!(await getPage(handle))) return interaction.editReply('Channel nahi mila. @handle check karo.');

            const data = await load();
            const postIn = interaction.options.getChannel('post_in');
            data[interaction.guildId] = {
                handle,
                postIn: postIn.id,
                keyword: (interaction.options.getString('keyword') || 'owlmc').toLowerCase(),
                posted: [],
            };
            await save(data);
            return interaction.editReply(`Ho gaya! **@${handle}** ki streams <#${postIn.id}> mein aayengi.`);
        } catch (error) {
            console.error('YouTube command error:', error.message);
            return interaction.editReply('Error aaya. Railway logs check karo.');
        }
    },
};
