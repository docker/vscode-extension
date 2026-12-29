import {
  BottomBarPanel,
  EditorView,
  TextEditor,
  VSBrowser,
} from 'vscode-extension-tester';
import * as path from 'path';
import { expect } from 'chai';

describe('Bake CodeLens', function () {
  let bottomBar: BottomBarPanel;
  let editorView: EditorView;

  before(async function () {
    this.timeout(30000);
    bottomBar = new BottomBarPanel();
    editorView = new EditorView();

    await VSBrowser.instance.openResources(
      path.join('test', 'resources'),
      path.join('test', 'resources', 'docker-bake.hcl'),
    );
  });

  after(async function () {
    await bottomBar.toggle(false);
    await editorView.closeAllEditors();
  });

  it('clicking Print CodeLens executes task without Tasks output errors', async function () {
    this.timeout(30000);

    const editor = (await editorView.openEditor(
      'docker-bake.hcl',
    )) as TextEditor;

    const printLens = await editor.getDriver().wait(async function () {
      return await editor.getCodeLens('Print');
    }, 15000);
    expect(printLens).to.not.be.undefined;

    await printLens!.click();

    await bottomBar.toggle(true);
    const terminalView = await bottomBar.openTerminalView();
    const taskExecuted = await terminalView.getDriver().wait(async function () {
      const text = await terminalView.getText();
      return text.includes('docker buildx bake --print -- a');
    }, 15000);
    expect(taskExecuted).to.be.true;

    // Allow VS Code to record the recently used task
    await new Promise((resolve) => setTimeout(resolve, 2000));

    const outputView = await bottomBar.openOutputView();
    const channels = await outputView.getChannelNames();
    if (channels.includes('Tasks')) {
      await outputView.selectChannel('Tasks');
      const outputText = await outputView.getText();
      expect(outputText).to.not.include(
        'neither specifies a command nor a dependsOn property',
      );
    }
  });
});
