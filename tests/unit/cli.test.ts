import { describe, expect, it } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('Crowdly CLI program', () => {
  it('configures name, description, and version', () => {
    const program = createProgram();
    expect(program.name()).toBe('crowdly');
    expect(program.version()).toBe('1.0.1');
    expect(program.description()).toContain('load testing CLI');
  });

  it('provides help output', () => {
    const program = createProgram();
    const helpText = program.helpInformation();
    expect(helpText).toContain('Usage: crowdly');
    expect(helpText).toContain('--version');
    expect(helpText).toContain('--help');
  });
});
