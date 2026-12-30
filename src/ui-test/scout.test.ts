import { expect } from 'chai';
import Module = require('module');

interface RecordedTask {
  definition: Record<string, unknown>;
  scope: unknown;
  name: string;
  source: string;
  execution: {
    command: string;
    args: string[];
    options?: Record<string, unknown>;
  };
}

interface RegisteredProvider {
  provideTasks: () => unknown[];
  resolveTask: (task: {
    definition: Record<string, unknown>;
  }) => RecordedTask | undefined;
}

describe('Scout Image Scan Task', function () {
  const registeredCommands = new Map<
    string,
    (...args: unknown[]) => Promise<unknown>
  >();
  const registeredProviders = new Map<string, RegisteredProvider>();
  const executedTasks: RecordedTask[] = [];
  let originalLoad: typeof Module.prototype.require;

  before(async function () {
    const moduleInternal = Module as unknown as {
      _load: (
        request: string,
        parent: NodeModule | null,
        isMain: boolean,
      ) => unknown;
    };
    originalLoad =
      moduleInternal._load as unknown as typeof Module.prototype.require;

    class MockShellExecution {
      command: string;
      args: string[];
      options?: Record<string, unknown>;

      constructor(
        command: string,
        args: string[],
        options?: Record<string, unknown>,
      ) {
        this.command = command;
        this.args = args;
        this.options = options;
      }
    }

    class MockTask {
      definition: Record<string, unknown>;
      scope: unknown;
      name: string;
      source: string;
      execution: MockShellExecution;

      constructor(
        definition: Record<string, unknown>,
        scope: unknown,
        name: string,
        source: string,
        execution: MockShellExecution,
      ) {
        this.definition = definition;
        this.scope = scope;
        this.name = name;
        this.source = source;
        this.execution = execution;
      }
    }

    const noopDisposable = { dispose: () => {} };
    const mockVscode = {
      Task: MockTask,
      ShellExecution: MockShellExecution,
      TaskScope: { Global: 1, Workspace: 2 },
      commands: {
        registerCommand: (
          id: string,
          cb: (...args: unknown[]) => Promise<unknown>,
        ) => {
          registeredCommands.set(id, cb);
          return noopDisposable;
        },
      },
      tasks: {
        registerTaskProvider: (type: string, provider: RegisteredProvider) => {
          registeredProviders.set(type, provider);
          return noopDisposable;
        },
        executeTask: (task: RecordedTask) => {
          executedTasks.push(task);
          return Promise.resolve();
        },
      },
      debug: {
        registerDebugConfigurationProvider: () => noopDisposable,
        registerDebugAdapterDescriptorFactory: () => noopDisposable,
        registerDebugAdapterTrackerFactory: () => noopDisposable,
      },
      window: {
        activeTextEditor: undefined,
        visibleTextEditors: [],
        onDidChangeActiveTextEditor: () => noopDisposable,
        onDidChangeVisibleTextEditors: () => noopDisposable,
        createTextEditorDecorationType: () => ({ dispose: () => {} }),
        createOutputChannel: () => ({
          appendLine: () => {},
          dispose: () => {},
        }),
        showErrorMessage: () => Promise.resolve(undefined),
      },
      workspace: {
        workspaceFolders: [{ uri: { fsPath: '/workspace' } }],
        textDocuments: [],
        getConfiguration: () => ({
          get: () => undefined,
          inspect: () => undefined,
        }),
        onDidChangeTextDocument: () => noopDisposable,
        onDidOpenTextDocument: () => noopDisposable,
        onDidChangeConfiguration: () => noopDisposable,
      },
      env: {
        machineId: 'test-machine',
        appHost: 'desktop',
        appName: 'Visual Studio Code',
        sessionId: 'test-session',
        onDidChangeTelemetryEnabled: () => noopDisposable,
      },
      extensions: {
        all: [],
      },
      ThemeColor: class ThemeColor {
        constructor(public id: string) {}
      },
      OverviewRulerLane: { Right: 4 },
    };

    moduleInternal._load = function (
      request: string,
      parent: NodeModule | null,
      isMain: boolean,
    ) {
      if (request === 'vscode') {
        return mockVscode;
      }
      if (request === 'vscode-languageclient/node') {
        return {
          DidChangeConfigurationNotification: {
            type: 'workspace/didChangeConfiguration',
          },
        };
      }
      if (request === './utils/lsp/lsp') {
        return {
          activateDockerNativeLanguageClient: async () => false,
          getNativeClient: () => ({}),
        };
      }
      if (request === './utils/monitor') {
        return {
          checkForDockerEngine: async () => false,
        };
      }
      if (request === './utils/spawnDockerCommand') {
        return {
          spawnDockerCommand: async () => true,
        };
      }
      if (request === './telemetry/client') {
        return {
          EVENT_CLIENT_HEARTBEAT: 'client_heartbeat',
          notifyBugsnag: () => {},
          publishTelemetry: () => {},
          queueTelemetryEvent: () => {},
        };
      }
      return (originalLoad as unknown as typeof moduleInternal._load).call(
        this,
        request,
        parent,
        isMain,
      );
    };

    const extensionPath = require.resolve('../extension');
    delete require.cache[extensionPath];
    const extension = require(extensionPath);
    await extension.activate({
      subscriptions: [],
      extension: { packageJSON: { version: '0.19.2' } },
    });
  });

  after(function () {
    const moduleInternal = Module as unknown as {
      _load: typeof Module.prototype.require;
    };
    moduleInternal._load = originalLoad;
  });

  beforeEach(function () {
    executedTasks.length = 0;
  });

  it('executes docker.scout.imageScan with docker-scout task definition instead of shell', async function () {
    const handler = registeredCommands.get('docker.scout.imageScan');
    expect(handler).to.be.a('function');

    await handler!({ fullTag: 'alpine:latest' });

    expect(executedTasks).to.have.lengthOf(1);
    const task = executedTasks[0];
    expect(task.definition).to.deep.equal({
      type: 'docker-scout',
      image: 'alpine:latest',
    });
    expect(task.execution.command).to.equal('docker');
    expect(task.execution.args).to.deep.equal([
      'scout',
      'cves',
      'alpine:latest',
    ]);
  });

  it('registers docker-scout task provider that resolves valid definitions and ignores empty ones', function () {
    const provider = registeredProviders.get('docker-scout');
    expect(provider).to.not.be.undefined;
    expect(provider!.provideTasks()).to.deep.equal([]);

    const resolved = provider!.resolveTask({
      definition: { type: 'docker-scout', image: 'alpine:latest' },
    });
    expect(resolved).to.not.be.undefined;
    expect(resolved!.definition).to.deep.equal({
      type: 'docker-scout',
      image: 'alpine:latest',
    });
    expect(resolved!.execution.command).to.equal('docker');
    expect(resolved!.execution.args).to.deep.equal([
      'scout',
      'cves',
      'alpine:latest',
    ]);

    const emptyResolved = provider!.resolveTask({
      definition: { type: 'docker-scout', image: '' },
    });
    expect(emptyResolved).to.be.undefined;
  });
});
