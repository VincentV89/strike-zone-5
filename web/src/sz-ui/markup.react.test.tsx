import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './button.react';
import { ChoiceGroup } from './choice-group.react';
import { Countdown } from './countdown.react';
import { Dialog } from './dialog.react';
import { HudPlate } from './hud-plate.react';
import { Icon } from './icon.react';
import { KeyCap } from './key-cap.react';
import { NavMenu } from './nav-menu.react';
import { Notice } from './notice.react';
import { Panel } from './panel.react';
import { ProgressBar } from './progress-bar.react';
import { RangeSetting } from './range-setting.react';
import { Stepper } from './stepper.react';
import { Table } from './table.react';
import { useReducedMotion } from './use-reduced-motion.react';
import { VisuallyHidden } from './visually-hidden.react';
import { Wordmark } from './wordmark.react';
import { formatDuration } from './format';

// Markup tests with react-dom/server in Node: no jsdom, no browser (TSD-SZ-05). They prove the
// markup shape and the render-path guarantees (BR-SZ-18). Real browser behaviour is not run.

function attr(html: string, name: string): string | undefined {
  const marker = ` ${name}="`;
  const at = html.indexOf(marker);
  if (at < 0) {
    return undefined;
  }
  const from = at + marker.length;
  return html.slice(from, html.indexOf('"', from));
}

function count(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

const noop = (): void => {};
const RANGE = { min: 60, max: 600, step: 30 };

describe('Button', () => {
  it('renders a native button of type button with the label as its name', () => {
    const html = renderToStaticMarkup(<Button label="Play Game" onActivate={noop} />);
    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).not.toContain('type="submit"');
    expect(html).toContain('>Play Game</button>');
    expect(html).toContain('data-variant="secondary"');
    expect(html).toContain('data-testid="sz-button"');
    expect(html).toContain('aria-disabled="false"');
  });

  it('maps the variant and falls back to secondary', () => {
    expect(renderToStaticMarkup(<Button label="x" variant="primary" onActivate={noop} />)).toContain('data-variant="primary"');
    expect(renderToStaticMarkup(<Button label="x" variant="destructive" onActivate={noop} />)).toContain('data-variant="destructive"');
    const unknown = 'weird' as unknown as 'primary';
    expect(renderToStaticMarkup(<Button label="x" variant={unknown} onActivate={noop} />)).toContain('data-variant="secondary"');
  });

  it('stays focusable when disabled: aria-disabled and no disabled attribute', () => {
    const html = renderToStaticMarkup(<Button label="x" disabled onActivate={noop} />);
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain(' disabled');
  });

  it('calls onActivate once and synchronously, and ignores a click when disabled', () => {
    let calls = 0;
    const active = Button({ label: 'x', onActivate: () => { calls++; } });
    const prevented: boolean[] = [];
    const click = (element: unknown): void => {
      (element as { props: { onClick: (e: { preventDefault: () => void }) => void } }).props.onClick({
        preventDefault: () => { prevented.push(true); },
      });
    };
    click(active);
    expect(calls).toBe(1);
    const off = Button({ label: 'x', disabled: true, onActivate: () => { calls++; } });
    click(off);
    expect(calls).toBe(1);
    expect(prevented).toEqual([true]);
  });

  it('renders an empty label as an empty button without throwing', () => {
    expect(renderToStaticMarkup(<Button label="" onActivate={noop} />)).toContain('></button>');
  });
});

describe('NavMenu', () => {
  it('renders a labelled nav with one list item per item', () => {
    const html = renderToStaticMarkup(
      <NavMenu label="Main menu" items={[<Button key="a" label="A" onActivate={noop} />, <Button key="b" label="B" onActivate={noop} />]} />,
    );
    expect(html).toContain('<nav');
    expect(html).toContain('aria-label="Main menu"');
    expect(count(html, '<li')).toBe(2);
    expect(html.indexOf('>A<')).toBeLessThan(html.indexOf('>B<'));
  });
});

describe('ChoiceGroup', () => {
  const bots = [1, 2, 3, 5, 8].map((n) => ({ value: n, label: String(n) }));

  it('renders a fieldset with a legend and one radio per option, one checked', () => {
    const html = renderToStaticMarkup(
      <ChoiceGroup name="bots" legend="CPU enemies" options={bots} value={5} layout="chips" onChange={noop} />,
    );
    expect(html).toContain('<fieldset');
    expect(html).toContain('<legend');
    expect(count(html, 'type="radio"')).toBe(5);
    expect(count(html, 'checked=""')).toBe(1);
    expect(html).toContain('data-layout="chips"');
    expect(html).toContain('name="bots"');
    expect(html).toContain('id="bots-3"');
    expect(html).toContain('data-selected="true"');
  });

  it('shows the fall-back when the value is not an option, and does not call onChange', () => {
    let calls = 0;
    const html = renderToStaticMarkup(
      <ChoiceGroup name="b" legend="l" options={bots} value={99} fallbackValue={3} layout="cards" onChange={() => { calls++; }} />,
    );
    expect(count(html, 'checked=""')).toBe(1);
    expect(html).toContain('data-layout="cards"');
    expect(calls).toBe(0);
  });

  it('shows the reason of a disabled option as visible text and does not select it', () => {
    const options = [
      { value: 'a', label: 'Desert Compound' },
      { value: 'b', label: 'Industrial Warehouse', disabledReason: 'Not in this build' },
    ];
    const html = renderToStaticMarkup(
      <ChoiceGroup name="map" legend="Map" options={options} value="b" layout="cards" onChange={noop} />,
    );
    expect(html).toContain('Not in this build');
    expect(html).toContain('data-disabled="true"');
    expect(html).toContain('disabled=""');
    expect(count(html, 'checked=""')).toBe(1);
    expect(html.indexOf('checked=""')).toBeLessThan(html.indexOf('Industrial'));
  });

  it('renders only the fieldset and legend for an empty list, and no selection when none is enabled', () => {
    const empty = renderToStaticMarkup(<ChoiceGroup name="e" legend="Empty" options={[]} value="x" layout="chips" onChange={noop} />);
    expect(empty).toContain('Empty');
    expect(count(empty, 'type="radio"')).toBe(0);
    const none = renderToStaticMarkup(
      <ChoiceGroup name="n" legend="L" options={[{ value: 1, label: 'one', disabledReason: 'r' }]} value={1} layout="chips" onChange={noop} />,
    );
    expect(count(none, 'checked=""')).toBe(0);
  });

  it('renders duplicate values by index without a collision', () => {
    const html = renderToStaticMarkup(
      <ChoiceGroup name="d" legend="L" options={[{ value: 1, label: 'x' }, { value: 1, label: 'y' }]} value={1} layout="chips" onChange={noop} />,
    );
    expect(html).toContain('id="d-0"');
    expect(html).toContain('id="d-1"');
    expect(count(html, 'checked=""')).toBe(1);
  });

  it('hands the option value, not its text, to onChange', () => {
    const seen: number[] = [];
    const element = ChoiceGroup({ name: 'b', legend: 'l', options: bots, value: 1, layout: 'chips', onChange: (v: number) => { seen.push(v); } });
    const fieldset = element as unknown as { props: { children: unknown[] } };
    const labels = fieldset.props.children[1] as { props: { children: unknown[] } }[];
    const radio = labels[3]?.props.children[0] as { props: { onChange: () => void } };
    radio.props.onChange();
    expect(seen).toEqual([5]);
  });
});

describe('RangeSetting', () => {
  it('renders a native range input with the snapped value and a formatted output', () => {
    const html = renderToStaticMarkup(
      <RangeSetting id="vol" label="Master volume" min={0} max={1} step={0.05} value={0.8} format={{ kind: 'percent' }} onChange={noop} />,
    );
    expect(html).toContain('type="range"');
    expect(html).toContain('min="0"');
    expect(html).toContain('max="1"');
    expect(html).toContain('step="0.05"');
    expect(html).toContain('value="0.8"');
    expect(html).toContain('aria-valuetext="80%"');
    expect(html).toContain('<output');
    expect(html).toContain('>80%</output>');
    expect(html).toContain('for="vol"');
    expect(html).not.toContain(' disabled');
  });

  it('displays the snapped value of an off-step or out-of-range value', () => {
    const html = renderToStaticMarkup(
      <RangeSetting id="d" label="L" min={60} max={110} step={5} value={77.5} format={{ kind: 'degrees' }} onChange={noop} />,
    );
    expect(html).toContain('value="80"');
    expect(html).toContain('>80\u00B0</output>');
  });

  it('renders a natively disabled input for an invalid range and never throws', () => {
    const html = renderToStaticMarkup(
      <RangeSetting id="x" label="L" min={5} max={1} step={0} value={3} format={{ kind: 'plain' }} onChange={noop} />,
    );
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('min=');
  });

  it('reports the snapped value on input and ignores NaN', () => {
    const seen: number[] = [];
    const element = RangeSetting({
      id: 'v', label: 'L', ...RANGE, value: 180, format: { kind: 'plain' }, onChange: (v: number) => { seen.push(v); },
    }) as unknown as { props: { children: { props: { onChange?: (e: { currentTarget: { valueAsNumber: number } }) => void } }[] } };
    const input = element.props.children[1];
    input?.props.onChange?.({ currentTarget: { valueAsNumber: 190 } });
    input?.props.onChange?.({ currentTarget: { valueAsNumber: Number.NaN } });
    expect(seen).toEqual([180]);
  });
});

describe('Stepper', () => {
  const props = { id: 'dur', label: 'Round duration', ...RANGE, format: formatDuration, decreaseLabel: 'Shorter', increaseLabel: 'Longer', onChange: noop };

  it('renders a group with two named buttons and a polite output', () => {
    const html = renderToStaticMarkup(<Stepper {...props} value={180} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Shorter"');
    expect(html).toContain('aria-label="Longer"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('>3:00</output>');
    expect(count(html, 'aria-disabled="false"')).toBe(2);
    expect(attr(html, 'aria-labelledby')).toBe(`dur-label`);
  });

  it('makes the button at a bound aria-disabled, not natively disabled', () => {
    const top = renderToStaticMarkup(<Stepper {...props} value={600} />);
    expect(top).toContain('>10:00</output>');
    expect(top.indexOf('aria-disabled="true"')).toBeGreaterThan(top.indexOf('>10:00<'));
    expect(top).not.toContain(' disabled');
    const bottom = renderToStaticMarkup(<Stepper {...props} value={60} />);
    expect(bottom.indexOf('aria-disabled="true"')).toBeLessThan(bottom.indexOf('>1:00<'));
  });

  it('makes both buttons aria-disabled for an invalid range', () => {
    const html = renderToStaticMarkup(<Stepper {...props} min={5} max={1} step={0} value={3} />);
    expect(count(html, 'aria-disabled="true"')).toBe(2);
  });

  it('survives a format function that throws', () => {
    const boom = (): string => {
      throw new Error('format');
    };
    expect(() => renderToStaticMarkup(<Stepper {...props} format={boom} value={180} />)).not.toThrow();
  });

  it('calls onChange with the next value, and not at a bound', () => {
    const seen: number[] = [];
    const click = (value: number, which: 'down' | 'up'): void => {
      const element = Stepper({ ...props, value, onChange: (v: number) => { seen.push(v); } }) as unknown as {
        props: { children: { props: { onClick?: (e: { preventDefault: () => void }) => void } }[] };
      };
      const button = element.props.children[which === 'down' ? 1 : 3];
      button?.props.onClick?.({ preventDefault: noop });
    };
    click(180, 'up');
    click(180, 'down');
    click(600, 'up');
    click(60, 'down');
    expect(seen).toEqual([210, 150]);
  });
});

describe('Panel', () => {
  it('renders a section labelled by its heading, level 2 by default', () => {
    const html = renderToStaticMarkup(<Panel heading="About" headingLevel={2}>body</Panel>);
    expect(html).toContain('<section');
    expect(html).toContain('<h2');
    const labelledBy = attr(html, 'aria-labelledby');
    expect(labelledBy).toBeDefined();
    expect(attr(html.slice(html.indexOf('<h2')), 'id')).toBe(labelledBy);
  });

  it('renders main for the main landmark and the three heading levels', () => {
    expect(renderToStaticMarkup(<Panel landmark="main" heading="H" headingLevel={1}>x</Panel>)).toContain('<main');
    expect(renderToStaticMarkup(<Panel landmark="main" heading="H" headingLevel={1}>x</Panel>)).toContain('<h1');
    expect(renderToStaticMarkup(<Panel heading="H" headingLevel={3}>x</Panel>)).toContain('<h3');
  });

  it('uses a given id for the heading', () => {
    const html = renderToStaticMarkup(<Panel id="about-heading" heading="H" headingLevel={2}>x</Panel>);
    expect(html).toContain('aria-labelledby="about-heading"');
    expect(html).toContain('id="about-heading"');
  });
});

describe('Dialog', () => {
  const base = { title: 'Paused', defaultAction: 'resume', viewKey: 'menu' } as const;

  it('renders a dialog element that is not open, with a focusable heading', () => {
    const html = renderToStaticMarkup(
      <Dialog {...base} escapeAction="resume" onEscape={noop}>
        <Button id="resume" label="Resume Game" onActivate={noop} />
      </Dialog>,
    );
    expect(html).toContain('<dialog');
    expect(html).not.toContain(' open');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('>Paused</h2>');
    expect(html).not.toContain('role=');
    expect(html).not.toContain('aria-describedby');
  });

  it('adds the alertdialog role and the description link only when asked', () => {
    const html = renderToStaticMarkup(
      <Dialog {...base} kind="alertdialog" description="The map did not load." escapeAction="none">x</Dialog>,
    );
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('The map did not load.');
  });
});

describe('Notice', () => {
  it('renders a status with an icon and the text', () => {
    const html = renderToStaticMarkup(<Notice text="Settings are not saved" icon="warn" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('data-icon="warn"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('Settings are not saved');
    expect(html).not.toContain('<button');
  });

  it('renders the dismiss button only with a label and a handler', () => {
    expect(renderToStaticMarkup(<Notice text="t" dismissible dismissLabel="Dismiss" onDismiss={noop} />)).toContain('>Dismiss</button>');
    expect(renderToStaticMarkup(<Notice text="t" dismissible onDismiss={noop} />)).not.toContain('<button');
    expect(renderToStaticMarkup(<Notice text="t" dismissible dismissLabel="Dismiss" />)).not.toContain('<button');
  });

  it('defaults to the info icon', () => {
    expect(renderToStaticMarkup(<Notice text="t" />)).toContain('data-icon="info"');
  });
});

describe('ProgressBar', () => {
  it('renders a native progress element with a label, a percent and an empty status', () => {
    const html = renderToStaticMarkup(<ProgressBar label="Loading" progress={0.376} valueMessage={(p) => `${p}`} />);
    expect(html).toContain('<progress');
    expect(html).toContain('max="100"');
    expect(html).toContain('value="37"');
    expect(html).toContain('>37%<');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-labelledby=');
  });

  it('clamps and shows the status text when given', () => {
    const html = renderToStaticMarkup(<ProgressBar label="L" progress={Number.NaN} valueMessage={() => ''} statusText="Still loading" />);
    expect(html).toContain('value="0"');
    expect(html).toContain('Still loading');
    expect(renderToStaticMarkup(<ProgressBar label="L" progress={9} valueMessage={() => ''} />)).toContain('value="100"');
  });
});

describe('Countdown', () => {
  it('mounts an empty assertive live region for null', () => {
    const html = renderToStaticMarkup(<Countdown value={null} goText="Go" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('></span>');
  });

  it('shows the number, then the go text at 0', () => {
    expect(renderToStaticMarkup(<Countdown value={3} goText="Go" />)).toContain('>3</span>');
    expect(renderToStaticMarkup(<Countdown value={0} goText="Go" />)).toContain('>Go</span>');
    expect(renderToStaticMarkup(<Countdown value={-2} goText="Go" />)).toContain('></span>');
  });
});

describe('Table and KeyCap', () => {
  it('renders a hidden caption, row headers and two columns', () => {
    const html = renderToStaticMarkup(
      <Table caption="Round statistics" rows={[{ header: 'Kills', value: '3' }, { header: 'Accuracy', value: '0.0% (0 of 0)' }]} />,
    );
    expect(html).toContain('<caption class="sz-visually-hidden">Round statistics</caption>');
    expect(count(html, 'scope="row"')).toBe(2);
    expect(count(html, '<td>')).toBe(2);
    expect(html).not.toContain('<thead');
    expect(html).toContain('0.0% (0 of 0)');
  });

  it('adds column headers for the Controls table', () => {
    const html = renderToStaticMarkup(<Table caption="Controls" columnHeaders={['Action', 'Input']} rows={[]} />);
    expect(html).toContain('<thead');
    expect(count(html, 'scope="col"')).toBe(2);
    expect(html).toContain('>Action</th>');
  });

  it('renders a key cap as kbd', () => {
    expect(renderToStaticMarkup(<KeyCap>Left Shift</KeyCap>)).toBe('<kbd class="sz-keycap">Left Shift</kbd>');
  });
});

describe('HudPlate, Wordmark, Icon, VisuallyHidden', () => {
  it('renders the plate with three elements and the emphasis flag', () => {
    const html = renderToStaticMarkup(<HudPlate caption="Health">100</HudPlate>);
    expect(count(html, '<')).toBe(count(html, '>'));
    expect(count(html, '<div') + count(html, '<span')).toBe(3);
    expect(html).toContain('data-emphasis="false"');
    expect(renderToStaticMarkup(<HudPlate caption="c" emphasis>1</HudPlate>)).toContain('data-emphasis="true"');
  });

  it('renders the wordmark with a decorative svg and the name as live text', () => {
    const html = renderToStaticMarkup(<Wordmark name="StrikeZone" />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).toContain('>StrikeZone</span>');
    expect(html).not.toContain('<img');
  });

  it('renders each icon as a decorative svg and nothing for an unknown name', () => {
    for (const name of ['check', 'cross', 'warning', 'info'] as const) {
      const html = renderToStaticMarkup(<Icon name={name} />);
      expect(html).toContain('<svg');
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('<path');
    }
    expect(renderToStaticMarkup(<Icon name={'nope' as unknown as 'check'} />)).toBe('');
  });

  it('renders visually hidden text in the clip class', () => {
    expect(renderToStaticMarkup(<VisuallyHidden>hidden</VisuallyHidden>)).toBe('<span class="sz-visually-hidden">hidden</span>');
  });
});

describe('useReducedMotion', () => {
  it('gives false on the server and without matchMedia', () => {
    function Probe() {
      return <span>{String(useReducedMotion())}</span>;
    }
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>false</span>');
  });
});

describe('render paths never throw (BR-SZ-18)', () => {
  it('renders every component with hostile props', () => {
    // Values React itself can render as children. An object as a child makes React throw before
    // any sz-ui code runs, so it is outside this guarantee (props are typed text or numbers).
    const hostile = [undefined, null, 0, Number.NaN, '', []] as unknown[];
    for (const value of hostile) {
      const v = value as never;
      expect(() => renderToStaticMarkup(<Button label={v} onActivate={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<ChoiceGroup name={v} legend={v} options={v} value={v} layout={v} onChange={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<RangeSetting id={v} label={v} min={v} max={v} step={v} value={v} format={v} onChange={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<Stepper id={v} label={v} value={v} min={v} max={v} step={v} format={v} decreaseLabel={v} increaseLabel={v} onChange={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<Notice text={v} icon={v} dismissible={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<ProgressBar label={v} progress={v} valueMessage={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<Countdown value={v} goText={v} />)).not.toThrow();
      expect(() => renderToStaticMarkup(<Icon name={v} />)).not.toThrow();
    }
  });
});
