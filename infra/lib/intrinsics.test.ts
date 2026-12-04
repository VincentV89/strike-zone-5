import { describe, expect, it } from 'vitest';
import { UNKNOWN_TOKEN, dig, getAttTarget, isUnknown, normalise, prop, refTarget } from './intrinsics.js';

describe('normalise', () => {
  it('renders plain scalars as text', () => {
    expect(normalise('abc')).toBe('abc');
    expect(normalise(7)).toBe('7');
    expect(normalise(false)).toBe('false');
  });

  it('renders Ref, pseudo parameters and GetAtt', () => {
    expect(normalise({ Ref: 'Bucket' })).toBe('{Ref:Bucket}');
    expect(normalise({ Ref: 'AWS::AccountId' })).toBe('{AWS::AccountId}');
    expect(normalise({ 'Fn::GetAtt': ['Fn', 'Arn'] })).toBe('{GetAtt:Fn.Arn}');
    expect(normalise({ 'Fn::GetAtt': 'Fn.Arn' })).toBe('{GetAtt:Fn.Arn}');
  });

  it('joins parts, including nested intrinsics', () => {
    const value = { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':x/', { Ref: 'Dist' }]] };
    expect(normalise(value)).toBe('arn:{AWS::Partition}:x/{Ref:Dist}');
    expect(normalise({ 'Fn::Join': ['-', ['a', 'b']] })).toBe('a-b');
  });

  it('fails closed on shapes it does not understand', () => {
    expect(normalise({ 'Fn::ImportValue': 'x' })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::FindInMap': ['m', 'k', 'v'] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::If': ['c', 'a', 'b'] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::GetAZs': '' })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ Ref: 'A', Other: 1 })).toBe(UNKNOWN_TOKEN);
    expect(normalise(['a'])).toBe(UNKNOWN_TOKEN);
    expect(normalise(null)).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Join': ['', [{ 'Fn::Select': [0, []] }]] })).toContain(UNKNOWN_TOKEN);
    expect(isUnknown(normalise({ 'Fn::Join': ['', [{ 'Fn::Select': [0, []] }]] }))).toBe(true);
  });
});

describe('Fn::Sub (review finding 5)', () => {
  it('renders variables as Ref, GetAtt or pseudo parameters', () => {
    expect(normalise({ 'Fn::Sub': 'arn:${AWS::Partition}:s3:::${Bucket}/*' })).toBe('arn:{AWS::Partition}:s3:::{Ref:Bucket}/*');
    expect(normalise({ 'Fn::Sub': '${Fn.Arn}' })).toBe('{GetAtt:Fn.Arn}');
    expect(normalise({ 'Fn::Sub': 'plain' })).toBe('plain');
  });

  it('keeps an escaped ${!Literal} as literal text', () => {
    expect(normalise({ 'Fn::Sub': 'a-${!Literal}-b' })).toBe('a-${Literal}-b');
  });

  it('replaces a variable from the list form with the rendering of its value', () => {
    const value = { 'Fn::Sub': ['${bucket}/key', { bucket: { Ref: 'Site' } }] };
    expect(normalise(value)).toBe('{Ref:Site}/key');
  });

  it('is unknown when a variable value cannot be rendered, or the shape is wrong', () => {
    expect(isUnknown(normalise({ 'Fn::Sub': ['${x}', { x: { 'Fn::ImportValue': 'v' } }] }))).toBe(true);
    expect(normalise({ 'Fn::Sub': 5 })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Sub': ['only one'] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Sub': ['x', 'not a map'] })).toBe(UNKNOWN_TOKEN);
  });
});

describe('Fn::Select and Fn::Split (review finding 5)', () => {
  it('selects from a literal list, with a numeric or numeric-string index', () => {
    expect(normalise({ 'Fn::Select': [1, ['a', 'b', 'c']] })).toBe('b');
    expect(normalise({ 'Fn::Select': ['2', ['a', 'b', 'c']] })).toBe('c');
    expect(normalise({ 'Fn::Select': [0, [{ Ref: 'X' }]] })).toBe('{Ref:X}');
  });

  it('selects from a Fn::Split of a renderable string', () => {
    expect(normalise({ 'Fn::Select': [1, { 'Fn::Split': [':', 'arn:aws:s3'] }] })).toBe('aws');
    const nested = { 'Fn::Select': [0, { 'Fn::Split': ['/', { 'Fn::Sub': '${Id}/x' }] }] };
    expect(normalise(nested)).toBe('{Ref:Id}');
  });

  it('is unknown for an index out of range, a bad index, an unrenderable split or a bare split', () => {
    expect(normalise({ 'Fn::Select': [5, ['a']] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [-1, ['a']] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [1.5, ['a', 'b']] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [0, { 'Fn::GetAZs': '' }] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [0, { 'Fn::Split': [',', { 'Fn::ImportValue': 'v' }] }] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [0, { 'Fn::Split': ['', 'ab'] }] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Split': [',', 'a,b'] })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Select': [0] })).toBe(UNKNOWN_TOKEN);
  });
});

describe('targets and reads', () => {
  it('extracts the logical id of a Ref or a GetAtt and nothing else', () => {
    expect(refTarget('{Ref:Site}')).toBe('Site');
    expect(refTarget('{AWS::Region}')).toBeUndefined();
    expect(refTarget('Site')).toBeUndefined();
    expect(getAttTarget('{GetAtt:Site.Arn}')).toBe('Site');
    expect(getAttTarget('{Ref:Site}')).toBeUndefined();
  });

  it('reads own properties only', () => {
    const inherited = Object.create({ secret: 1 }) as Record<string, unknown>;
    expect(prop(inherited, 'secret')).toBeUndefined();
    expect(prop({ a: { b: 2 } }, 'a')).toEqual({ b: 2 });
    expect(dig({ a: { b: 2 } }, 'a', 'b')).toBe(2);
    expect(dig({ a: 1 }, 'a', 'b')).toBeUndefined();
  });
});
