import * as assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Client, Collection } from 'discord.js';
import { Bot } from '../src/bot';
import { handlePromise, reportError, safeListener } from '../src/errors';

class MockClient extends EventEmitter {
    public user = {
        id: 'bot-user-id',
        setActivity: () => ({}),
    };
    public application = {
        commands: {
            set: async () => new Collection(),
        },
    };
    public channels = {
        resolve: (_id: string): any => null,
    };
    public guilds = {
        cache: new Collection(),
        resolve: (_id: string): any => null,
    };
    public login = async (_token: string) => 'logged-in';
}

function createTempDataDir(): { tmpDir: string; restoreCwd: () => void } {
    const prevCwd = process.cwd();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goblin-issue16-'));
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'data', 'rps.json'), '[]');
    process.chdir(tmpDir);
    return {
        tmpDir,
        restoreCwd: () => {
            process.chdir(prevCwd);
            fs.rmSync(tmpDir, { recursive: true, force: true });
        },
    };
}

function createBaseCommandInteraction(commandName: string, optionsData: any[] = []): any {
    return {
        commandName,
        user: {
            id: 'user-1',
            username: 'tester',
            bot: false,
            toString: () => '<@user-1>',
        },
        channelId: 'channel-1',
        guildId: 'guild-1',
        replied: false,
        deferred: false,
        isCommand: () => true,
        isButton: () => false,
        inGuild: () => true,
        options: { data: optionsData },
        reply: async () => ({ id: 'reply-1' }),
        fetchReply: async () => ({ id: 'reply-1' }),
        channel: {
            messages: {
                fetch: async () => new Collection(),
                delete: async () => ({}),
            },
            createWebhook: async () => ({
                send: async () => ({}),
            }),
        },
        guild: {
            ownerId: 'owner-1',
            fetchOwner: async () => ({
                send: async () => ({}),
            }),
            fetchWebhooks: async () => new Collection(),
            members: {
                resolve: () => ({
                    roles: {
                        highest: {
                            permissions: {
                                has: () => true,
                            },
                        },
                        cache: {
                            has: () => false,
                        },
                        add: async () => ({}),
                        remove: async () => ({}),
                    },
                }),
            },
            roles: {
                resolve: (id: string) => ({ id, name: 'TestRole' }),
            },
        },
    };
}

async function flushMicrotasks(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 25));
}

describe('Issue #16: Promise rejection handling', () => {
    let restoreCwd: () => void;
    let origSetInterval: typeof global.setInterval;
    let intervalCallbacks: Array<{ fn: () => void; ms: number }>;
    let unhandledRejections: unknown[];
    let onUnhandledRejection: (reason: unknown) => void;
    let consoleErrors: string[];
    let origConsoleError: typeof console.error;

    beforeEach(() => {
        ({ restoreCwd } = createTempDataDir());
        intervalCallbacks = [];
        origSetInterval = global.setInterval;
        (global as any).setInterval = (fn: () => void, ms: number) => {
            intervalCallbacks.push({ fn, ms });
            return { unref: () => {} } as any;
        };

        unhandledRejections = [];
        onUnhandledRejection = (reason: unknown) => {
            unhandledRejections.push(reason);
        };
        process.on('unhandledRejection', onUnhandledRejection);

        consoleErrors = [];
        origConsoleError = console.error;
        console.error = (...args: unknown[]) => {
            consoleErrors.push(args.map((a) => (a instanceof Error ? a.stack || a.message : String(a))).join(' '));
        };
    });

    afterEach(() => {
        process.off('unhandledRejection', onUnhandledRejection);
        global.setInterval = origSetInterval;
        console.error = origConsoleError;
        restoreCwd();
    });

    it('handles rejection when interaction.reply rejects in slash commands', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        const interaction = createBaseCommandInteraction('hj');
        interaction.reply = () => Promise.reject(new Error('Discord reply failed'));

        client.emit('interactionCreate', interaction);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(
            consoleErrors.some((msg) => msg.includes('Discord reply failed') && msg.includes('promises.test')),
            'Expected contextual error log with stack/line information'
        );
    });

    it('handles rejection when awaited Discord API call fails inside interactionCreate', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        const interaction = createBaseCommandInteraction('admin', [{ value: 'removeMessages 5' }]);
        interaction.channel.messages.fetch = () => Promise.reject(new Error('Missing Access'));

        client.emit('interactionCreate', interaction);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(
            consoleErrors.some((msg) => msg.includes('Missing Access')),
            'Expected error log for messages.fetch failure'
        );
    });

    it('handles rejection when messages.delete rejects in /admin removeMessages', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        const messages = new Collection<string, any>();
        messages.set('m1', { id: 'm1' });

        const interaction = createBaseCommandInteraction('admin', [{ value: 'removeMessages 1' }]);
        interaction.channel.messages.fetch = async () => messages;
        interaction.channel.messages.delete = () => Promise.reject(new Error('Cannot delete message'));

        client.emit('interactionCreate', interaction);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(
            consoleErrors.some((msg) => msg.includes('Cannot delete message')),
            'Expected error log for messages.delete failure'
        );
    });

    it('handles rejections in /anon snitching, webhook edit/send, and webhook creation', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        // Enable snitching first
        const enableSnitch = createBaseCommandInteraction('admin', [{ value: 'enableSnitching' }]);
        client.emit('interactionCreate', enableSnitch);
        await flushMicrotasks();

        // Case 1: existing webhook whose edit/send rejects and owner.send rejects
        const hooks = new Collection<string, any>();
        hooks.set('h1', {
            owner: { id: 'bot-user-id' },
            edit: async () => ({}),
            send: () => Promise.reject(new Error('Webhook send failed')),
        });

        const anon1 = createBaseCommandInteraction('anon', [{ value: 'kill' }]);
        anon1.guild.fetchOwner = async () => ({
            send: () => Promise.reject(new Error('Owner DMs closed')),
        });
        anon1.guild.fetchWebhooks = async () => hooks;

        client.emit('interactionCreate', anon1);
        await flushMicrotasks();

        // Case 2: creating a new webhook where new_webhook.send rejects
        const anon2 = createBaseCommandInteraction('anon', [{ value: 'hello' }]);
        anon2.guild.fetchWebhooks = async () => new Collection();
        anon2.channel.createWebhook = async () => ({
            send: () => Promise.reject(new Error('New webhook send failed')),
        });

        client.emit('interactionCreate', anon2);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(consoleErrors.some((msg) => msg.includes('Owner DMs closed')));
        assert.ok(consoleErrors.some((msg) => msg.includes('Webhook send failed')));
        assert.ok(consoleErrors.some((msg) => msg.includes('New webhook send failed')));
    });

    it('handles rejections in button interactions (reaction roles and rps)', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        // Create reaction role button via /admin reactionRoles
        let createdCustomId = '';
        const createRoleMsg = createBaseCommandInteraction('admin', [{ value: 'reactionRoles <@&role-1>' }]);
        createRoleMsg.reply = async (opts: any) => {
            createdCustomId = opts.components[0].components[0].data.custom_id;
            return { id: 'role-msg-1' };
        };
        client.emit('interactionCreate', createRoleMsg);
        await flushMicrotasks();
        assert.ok(createdCustomId.startsWith('role|'));

        // Click role button when roles.add rejects
        const guildObj = {
            roles: {
                resolve: (id: string) => ({ id, name: 'TestRole' }),
            },
            members: {
                resolve: () => ({
                    roles: {
                        cache: { has: () => false },
                        add: () => Promise.reject(new Error('Missing Manage Roles')),
                        remove: async () => ({}),
                    },
                }),
            },
        };
        client.guilds.resolve = () => guildObj;

        const roleClick: any = {
            customId: createdCustomId,
            user: { id: 'user-2' },
            guild: guildObj,
            replied: false,
            deferred: false,
            isCommand: () => false,
            isButton: () => true,
            reply: async () => ({}),
        };
        client.emit('interactionCreate', roleClick);
        await flushMicrotasks();

        // Start RPS game and click button when reply rejects
        let rockCustomId = '';
        const rpsStart = createBaseCommandInteraction('rps', [
            { user: { id: 'user-2', bot: false } },
        ]);
        rpsStart.reply = async (opts: any) => {
            rockCustomId = opts.components[0].components[0].data.custom_id;
            return { id: 'rps-msg-1' };
        };
        rpsStart.fetchReply = async () => ({ id: 'rps-msg-1' });
        client.emit('interactionCreate', rpsStart);
        await flushMicrotasks();
        assert.ok(rockCustomId.startsWith('rps|'));

        const rpsClick: any = {
            customId: rockCustomId,
            message: { id: 'rps-msg-1' },
            user: { id: 'user-1' },
            replied: false,
            deferred: false,
            isCommand: () => false,
            isButton: () => true,
            reply: () => Promise.reject(new Error('RPS reply failed')),
        };
        client.emit('interactionCreate', rpsClick);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(consoleErrors.some((msg) => msg.includes('Missing Manage Roles')));
        assert.ok(consoleErrors.some((msg) => msg.includes('RPS reply failed')));
    });

    it('handles rejections in ready/slashCommands and reminder interval', async () => {
        const client = new MockClient();
        client.application.commands.set = () => Promise.reject(new Error('Slash command registration failed'));

        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        client.emit('ready');
        await flushMicrotasks();

        // Add a due reminder and trigger the 60s reminder interval
        const remindInteraction = createBaseCommandInteraction('remindme', [
            { name: 'time', value: 0 },
            { name: 'unit', value: 'minutes' },
            { name: 'reminder', value: 'test reminder' },
        ]);
        client.emit('interactionCreate', remindInteraction);
        await flushMicrotasks();

        client.channels.resolve = () => ({
            send: () => Promise.reject(new Error('Cannot send to channel')),
        });

        const reminderInterval = intervalCallbacks.find((entry) => entry.ms === 60_000);
        assert.ok(reminderInterval, 'Expected 60s reminder interval to be registered');
        reminderInterval.fn();
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0, 'Expected zero unhandled rejections');
        assert.ok(consoleErrors.some((msg) => msg.includes('Slash command registration failed')));
        assert.ok(consoleErrors.some((msg) => msg.includes('Cannot send to channel')));
    });

    it('handles missing channel in reminder interval without throwing', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();
        client.emit('ready');

        const remindInteraction = createBaseCommandInteraction('remindme', [
            { name: 'time', value: 0 },
            { name: 'unit', value: 'minutes' },
            { name: 'reminder', value: 'missing channel test' },
        ]);
        client.emit('interactionCreate', remindInteraction);
        await flushMicrotasks();

        client.channels.resolve = () => null;
        const reminderInterval = intervalCallbacks.find((entry) => entry.ms === 60_000);
        assert.ok(reminderInterval);
        reminderInterval.fn();
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0);
        assert.ok(consoleErrors.some((msg) => msg.includes('Could not resolve channel')));
    });

    it('handles fetchReply rejections in /poll and /rps', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        const pollInteraction = createBaseCommandInteraction('poll', [
            { name: 'question', value: 'Tabs or spaces?' },
            { name: 'a', value: 'Tabs' },
            { name: 'b', value: 'Spaces' },
        ]);
        pollInteraction.fetchReply = () => Promise.reject(new Error('Poll fetchReply failed'));
        client.emit('interactionCreate', pollInteraction);

        const rpsInteraction = createBaseCommandInteraction('rps', [
            { user: { id: 'user-2', bot: false } },
        ]);
        rpsInteraction.fetchReply = () => Promise.reject(new Error('RPS fetchReply failed'));
        client.emit('interactionCreate', rpsInteraction);
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0);
        assert.ok(consoleErrors.some((msg) => msg.includes('Poll fetchReply failed')));
        assert.ok(consoleErrors.some((msg) => msg.includes('RPS fetchReply failed')));
    });

    it('handles synchronous throws and non-Error rejections in error helpers', async () => {
        const resolved = await handlePromise(Promise.resolve(42), 'test:resolved');
        assert.equal(resolved, 42);

        const rejected = await handlePromise(Promise.reject('plain string failure'), 'test:rejected');
        assert.equal(rejected, undefined);

        const empty = await handlePromise(null, 'test:null');
        assert.equal(empty, undefined);

        const wrappedSync = safeListener('test:sync', () => {
            throw new Error('Sync failure');
        });
        wrappedSync();

        reportError('test:direct', new Error('Direct error'));

        assert.equal(unhandledRejections.length, 0);
        assert.ok(consoleErrors.some((msg) => msg.includes('[Goblin Error] [test:rejected] plain string failure')));
        assert.ok(consoleErrors.some((msg) => msg.includes('[Goblin Error] [test:sync]') && msg.includes('Sync failure')));
        assert.ok(consoleErrors.some((msg) => msg.includes('[Goblin Error] [test:direct]') && msg.includes('Direct error')));
    });

    it('preserves normal command and RPS gameplay behavior with zero regressions', async () => {
        const client = new MockClient();
        const bot = new Bot(client as unknown as Client, 'fake-token');
        await bot.listen();

        const replies: any[] = [];

        const rollInteraction = createBaseCommandInteraction('roll', [
            { name: 'sides', value: 6 },
            { name: 'amount', value: 2 },
        ]);
        rollInteraction.reply = async (payload: any) => {
            replies.push(payload);
            return { id: 'roll-1' };
        };
        client.emit('interactionCreate', rollInteraction);
        await flushMicrotasks();
        assert.equal(replies.length, 1);

        let rockId = '';
        let paperId = '';
        const rpsStart = createBaseCommandInteraction('rps', [
            { user: { id: 'user-2', bot: false } },
        ]);
        rpsStart.reply = async (opts: any) => {
            rockId = opts.components[0].components[0].data.custom_id;
            paperId = opts.components[0].components[1].data.custom_id;
            return { id: 'rps-game-1' };
        };
        rpsStart.fetchReply = async () => ({ id: 'rps-game-1' });
        client.emit('interactionCreate', rpsStart);
        await flushMicrotasks();

        const rpsOutcomes: any[] = [];
        client.emit('interactionCreate', {
            customId: rockId,
            message: { id: 'rps-game-1' },
            user: { id: 'user-1' },
            isCommand: () => false,
            isButton: () => true,
            reply: async (payload: any) => {
                rpsOutcomes.push(payload);
                return {};
            },
        });
        await flushMicrotasks();

        client.emit('interactionCreate', {
            customId: paperId,
            message: { id: 'rps-game-1' },
            user: { id: 'user-2' },
            isCommand: () => false,
            isButton: () => true,
            reply: async (payload: any) => {
                rpsOutcomes.push(payload);
                return {};
            },
        });
        await flushMicrotasks();

        assert.equal(unhandledRejections.length, 0);
        assert.equal(rpsOutcomes.length, 2);
        assert.equal(rpsOutcomes[0].content, 'Final decision submitted.');
        assert.ok(String(rpsOutcomes[1]).includes('chose rock, but <@user-2> chose paper.'));
    });
});
