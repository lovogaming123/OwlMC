import { Events } from 'discord.js';
import { checkStreams } from '../commands/Utility/youtube.js';

export default {
    name: Events.ClientReady,
    once: true,
    execute(client) {
        let running = false;
        const run = async () => {
            if (running) return;
            running = true;
            try {
                await checkStreams(client);
            } catch (error) {
                console.error('YouTube check error:', error.message);
            } finally {
                running = false;
            }
        };
        run();
        setInterval(run, 2 * 60 * 1000);
    },
};
