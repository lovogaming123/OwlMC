import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import { getFromDb, setInDb } from '../../utils/database.js';

const KEY = 'youtube:subscriptions';
const SUPPORT = '# 💖 Go show your support! 💖\n## 👍 Like  •  💬 Comment  •  🔔 Subscribe';
const LIVE_ROLE = 'YouTubez'; // live notification mein ye role bhi ping hoga

async function load() {
    const data = (await getFromDb(KEY, {})) || {};
    return structuredClone(data);
}

async function save(data) {
    if ((await setInDb(KEY, data)) === false) throw new Error('Database save fail hua');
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

    await post(client, guildId, sub, id, `🔴 @${sub.handle} just published a new livestream!\n${SUPPORT}`, LIVE_ROLE);
}

// Ek video ka link ek hi baar post hota hai
async function post(client, guildId, sub, id, title, roleName) {
    const latest = await load();
    const list = latest[guildId] || [];
    const current = list.find((c) => same(c.handle, sub.handle));
    if (!current || list.some((c) => c.posted.includes(id))) return;

    const channel = await client.channels.fetch(current.postIn);
    const role = roleName && (await channel.guild.roles.fetch())
        .find((r) => r.name.toLowerCase().includes(roleName.toLowerCase()));
    if (roleName && !role) console.warn(`YouTube warning: "${roleName}" role nahi mila`);

    await channel.send({
        content: `@everyone${role ? ` <@&${role.id}>` : ''}\n# ${title}\nhttps://youtu.be/${id}`,
        allowedMentions: { parse: ['everyone'], roles: role ? [role.id] : [] },
    });

    const after = await load();
    const saved = (after[guildId] || []).find((c) => same(c.handle, sub.handle));
    if (saved) {
        saved.posted = [...saved.posted, id].slice(-100);
        await save(after);
    }
}

// API key ho to official Data API, warna RSS feed
async function getUploads(channelId) {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    const url = key
        ? `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=10&playlistId=UU${channelId.slice(2)}&key=${key}`
        : `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`YouTube ${key ? 'API' : 'feed'}: ${res.status}`);

    if (key) {
        const { items = [] } = await res.json();
        return items.map(({ snippet, contentDetails }) => ({
            id: contentDetails.videoId,
            published: contentDetails.videoPublishedAt,
            text: `${snippet.title} ${snippet.description}`,
        })).reverse();
    }

    return (await res.text()).split('<entry>').slice(1).reverse().map((entry) => ({
        id: entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1],
        published: entry.match(/<published>([^<]+)<\/published>/)?.[1],
        text: entry,
    }));
}

async function checkVideos(client, guildId, sub) {
    // Purani videos post na hon, isliye jodne ke time ke baad wali hi lo
    if (!sub.since) {
        const data = await load();
        const saved = (data[guildId] || []).find((c) => same(c.handle, sub.handle));
        if (saved) {
            saved.since = new Date().toISOString();
            await save(data);
        }
        return;
    }

    const home = await getPage(sub.handle);
    const channelId = home?.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1];
    if (!channelId) throw new Error('Channel ID nahi mili');

    const entries = await getUploads(channelId);

    for (const { id, published, text } of entries) {
        if (!id || !published || new Date(published) < new Date(sub.since)) continue;
        if (sub.posted.includes(id) || !text.toLowerCase().includes(sub.keyword)) continue;

        // Live aur scheduled stream yahan nahi, wo live check sambhalta hai
        const watch = await fetch(`https://www.youtube.com/watch?v=${id}`, {
            headers: { 'Accept-Language': 'en-US,en', Cookie: 'SOCS=CAI' },
            signal: AbortSignal.timeout(15000),
        });
        const html = await watch.text();
        if (!html.includes('"isLiveContent":false') || html.includes('"isUpcoming":true')) continue;

        await post(client, guildId, sub, id, `📺 @${sub.handle} just published a new video!\n${SUPPORT}`);
    }
}

export async function checkStreams(client) {
    const data = await load();
    for (const [guildId, list] of Object.entries(data)) {
        for (const sub of list) {
            for (const check of [checkOne, checkVideos]) {
                try {
                    await check(client, guildId, sub);
                } catch (error) {
                    console.error(`YouTube check error (@${sub.handle}):`, error.message);
                }
            }
        }
    }
}

export default {
    category: 'Utility',
    data: new SlashCommandBuilder()
        .setName('youtube')
        .setDescription('YouTube video aur live auto-post')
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
                since: old?.since || new Date().toISOString(),
            }];
            await save(data);
            return interaction.editReply(`@${handle} jud gaya! Videos aur streams <#${postIn.id}> mein aayengi.`);
        } catch (error) {
            console.error('YouTube command error:', error.message);
            return interaction.editReply('Error aaya. Railway logs check karo.');
        }
    },
};
