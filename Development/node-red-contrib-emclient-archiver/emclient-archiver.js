
'use strict';

const archiver = require('./lib/archiver');

module.exports = function (RED) {

    function EmClientArchiver(config) {
        RED.nodes.createNode(this, config);

        const node = this;

        const settings = {
            source: config.source,
            destination: config.destination,
            workDir: config.workDir,
            mode: config.mode || 'test',
            pollSeconds: Number(config.pollSeconds) || 300,
            testIds: String(config.testIds || '83,169,233')
                .split(',')
                .map(v => Number(v.trim()))
                .filter(v => Number.isInteger(v) && v > 0),
            limit: config.limit
                ? Number(config.limit)
                : undefined
        };

        let watchTimer = null;
        let running = false;
        let stopped = false;

        // ----------------------------------------------------
        // OUTPUT 1: DASHBOARD DATA
        // ----------------------------------------------------

        function sendDashboard(data) {
            setStatus(`running (${data.progress}%)`,
                'blue',
                'dot',);                    
            node.send([
                {
                    topic: 'dashboard',
                    payload: data
                },
                null,
                null
            ]);
        }

        // ----------------------------------------------------
        // OUTPUT 2: PROCESSED DATA
        // ----------------------------------------------------

        function sendProcessed(data) {
            node.send([
                null,
                {
                    topic: 'processed',
                    payload: data
                },
                null
            ]);
        }

        // ----------------------------------------------------
        // OUTPUT 3: COMMANDS AND ERRORS
        // ----------------------------------------------------

        function sendCommand(data) {
            node.send([
                null,
                null,
                {
                    topic: 'command',
                    payload: data
                }
            ]);
        }

        // ----------------------------------------------------
        // NODE STATUS
        // ----------------------------------------------------

        function setStatus(status, color, shape) {
            node.status({
                fill: color,
                shape: shape || 'dot',
                text: status
            });
        }

        // ----------------------------------------------------
        // EXECUTE ARCHIVER
        // ----------------------------------------------------

        async function execute(mode) {
            if (running || stopped) {
                return;
            }

            running = true;

            setStatus(
                `Running: ${mode}`,
                'blue',
                'dot',
            );

            sendCommand({
                type: 'mode',
                command: mode,
                message: `Commando ontvangen: ${mode}`
            });

            try {
                const result = await archiver.runOnce(
                    {
                        ...settings,
                        mode
                    },
                    {
                        onDashboard: sendDashboard,
                        onProcessed: sendProcessed,
                        onCommand: sendCommand,

                        onStatus: function (status) {
                            node.status({
                                fill: 'blue',
                                shape: 'dot',
                                text: status
                            });
                        }
                    }
                );

                setStatus(
                    `completed (${result.processed}-${result.total})`,
                    result.statusCode ? 'yellow' : 'green',
                    'dot'
                );

                return result;

            } catch (err) {
                setStatus(`error (${processed}-${total})`, 'red', 'ring');

                sendCommand({
                    type: 'fatal_error',
                    message: err.message
                });

            } finally {
                running = false;
            }
        }

        // ----------------------------------------------------
        // WATCH MODE
        // ----------------------------------------------------

        function startWatch() {
            if (watchTimer) {
                sendCommand({
                    type: 'warning',
                    message: 'Watch is already active'
                });
                return;
            }

            const interval = Math.max(
                10,
                Number(config.pollSeconds) || 300
            ) * 1000;

            sendCommand({
                type: 'watch_started',
                message: 'Watch mode started'
            });

            execute('run');

            watchTimer = setInterval(() => {
                execute('run');
            }, interval);

            setStatus('Watch active', 'green');
        }

        function stopWatch() {
            if (watchTimer) {
                clearInterval(watchTimer);
                watchTimer = null;
            }

            sendCommand({
                type: 'watch_stopped',
                message: 'Watch mode stopped'
            });

            setStatus('Stopped', 'grey');
        }

        // ----------------------------------------------------
        // INPUT COMMANDS
        // ----------------------------------------------------

        node.on('input', async function (msg) {

            const payload = msg.mode || msg.payload || '';

            const mode = typeof payload === 'string'
                ? payload.toLowerCase()
                : String(
                    payload && (
                        payload.mode ||
                        settings.mode
                    ) || ''
                ).toLowerCase();

            switch (mode) {

                case 'test':
                    await execute('test');
                    break;

                case 'run':
                    await execute('run');
                    break;

                case 'watch':
                    startWatch();
                    break;

                case 'stop':
                    stopWatch();
                    break;

                default:
                    sendCommand({
                        type: 'error',
                        message: `Unknown command: ${mode}`
                    });

                    setStatus('Unknown command', 'red');
            }
        });

        // ----------------------------------------------------
        // NODE CLOSE
        // ----------------------------------------------------

        node.on('close', function (done) {
            
            stopped = true;

            if (watchTimer) {
                clearInterval(watchTimer);
                watchTimer = null;
            }

            setStatus('Closed', 'grey');

            if (typeof done === 'function') {
                done();
            }
        });
    }

    RED.nodes.registerType(
        'emclient-archiver',
        EmClientArchiver
    );
};
