const refuse = () => {
  throw new Error('dev_discord does not start programs or workers');
};

module.exports = {
  isMainThread: true,
  parentPort: null,
  workerData: null,
  threadId: 0,
  SHARE_ENV: Symbol('SHARE_ENV'),
  MessagePort: globalThis.MessagePort,
  MessageChannel: globalThis.MessageChannel,
  markAsUncloneable: () => undefined,
  Worker: class {
    constructor() {
      refuse();
    }
  },
  fork: refuse,
  spawn: refuse,
  exec: refuse,
  execFile: refuse,
};
