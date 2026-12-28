import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';

const FILE = (process.env.YOUTUBE_FILE || './youtube.json').trim();

// Volume na ho to redeploy par settings ud jayengi
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH;
if (!VOLUME || !resolve(FILE).startsWith(resolve(VOLUME) + sep)) {
    console.warn(`YouTube warning: ${FILE} volume par nahi hai (volume: ${VOLUME || 'juda nahi'})`);
}

async function load() {
    try {
        const data = JSON.parse(await readFile(FILE, 'utf8'));
        // Purani single-channel setting ko list mein badlo
        for (const [guildId, cfg] of Object.entries(data)) {
            if (!Array.isArray(cfg)) data[guildId] = cfg.handle ? [cfg] : [];
        }
        return data;
    } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
}

async function save(data) {
    await mkdir(dirname(FILE), { recursive: true });
    await writeFile(FILE, JSON.stringify(data, null, 2));
}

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

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

async function checkOne(client, guildId, sub) {
    const html = await getPage(sub.handle, '/live');
    if (!html || !html.includes('"isLiveNow":true')) return;

    const id = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1];
    const text = `${meta(html, 'og:title')} ${meta(html, 'og:description')}`.toLowerCase();
    if (!id || !text.includes(sub.keyword)) return;

    // Do YouTubers ek hi stream par hon to bhi link ek baar
    const latest = await load();
    const list = latest[guildId] || [];
    const current = list.find((c) => same(c.handle, sub.handle));
    if (!current || list.some((c) => c.posted.includes(id))) return;

    const channel = await client.channels.fetch(current.postIn);
    await channel.send({
        content: `@everyone 🔴 **@${current.handle}** live hai!\nhttps://youtu.be/${id}`,
        allowedMentions: { parse: ['everyone'] },
    });

    const after = await load();
    const saved = (after[guildId] || []).find((c) => same(c.handle, sub.handle));
    if (saved) {
        saved.posted = [...saved.posted, id].slice(-100);
        await save(after);
    }
}

export async function checkStreams(client) {
    const data = await load();
    for (const [guildId, list] of Object.entries(data)) {
        for (const sub of list) {
            try {
                await checkOne(client, guildId, sub);
            } catch (error) {
                console.error(`YouTube check error (@${sub.handle}):`, error.message);
            }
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
            .setName('add')
            .setDescription('YouTube channel jodo')
            .addStringOption((o) => o.setName('handle').setDescription('Jaise @OwlMC').setRequired(true))
            .addChannelOption((o) => o.setName('post_in').setDescription('Link kahan post ho')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
            .addStringOption((o) => o.setName('keyword').setDescription('Title mein ye word ho (default owlmc)')))
        .addSubcommand((sub) => sub
            .setName('remove')
            .setDescription('YouTube channel hatao')
            .addStringOption((o) => o.setName('handle').setDescription('Jaise @OwlMC').setRequired(true)))
        .addSubcommand((sub) => sub.setName('list').setDescription('Jude hue channels dekho')),

    async execute(interaction) {
        if (!interaction.deferred && !interaction.replied) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        }
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            return interaction.editReply('Iske liye Manage Server permission chahiye.');
        }

        try {
            const action = interaction.options.getSubcommand();
            const guildId = interaction.guildId;

            if (action === 'list') {
                const list = (await load())[guildId] || [];
                const lines = list.map((c) => `• @${c.handle} → <#${c.postIn}> (${c.keyword})`);
                return interaction.editReply(lines.join('\n') || 'Abhi koi channel juda nahi hai.');
            }

            const handle = interaction.options.getString('handle').trim().replace(/^@/, '');

            if (action === 'add' && !(await getPage(handle))) {
                return interaction.editReply('Channel nahi mila. @handle check karo.');
            }

            const data = await load();
            const list = data[guildId] || [];
            const old = list.find((c) => same(c.handle, handle));
            const rest = list.filter((c) => !same(c.handle, handle));

            if (action === 'remove') {
                if (!old) return interaction.editReply(`@${handle} list mein nahi hai.`);
                data[guildId] = rest;
                await save(data);
                return interaction.editReply(`@${handle} hata diya.`);
            }

            if (!old && rest.length >= 20) return interaction.editReply('Max 20 channels jud sakte hain.');

            const postIn = interaction.options.getChannel('post_in');
            data[guildId] = [...rest, {
                handle,
                postIn: postIn.id,
                keyword: (interaction.options.getString('keyword') || 'owlmc').toLowerCase(),
                posted: old?.posted || [],
            }];
            await save(data);
            return interaction.editReply(`@${handle} jud gaya! Streams <#${postIn.id}> mein aayengi.`);
        } catch (error) {
            console.error('YouTube command error:', error.message);
            return interaction.editReply('Error aaya. Railway logs check karo.');
        }
    },
};
