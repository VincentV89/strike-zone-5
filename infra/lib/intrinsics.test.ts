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
    expect(normalise({ 'Fn::Sub': 'x' })).toBe(UNKNOWN_TOKEN);
    expect(normalise({ Ref: 'A', Other: 1 })).toBe(UNKNOWN_TOKEN);
    expect(normalise(['a'])).toBe(UNKNOWN_TOKEN);
    expect(normalise(null)).toBe(UNKNOWN_TOKEN);
    expect(normalise({ 'Fn::Join': ['', [{ 'Fn::Select': [0, []] }]] })).toContain(UNKNOWN_TOKEN);
    expect(isUnknown(normalise({ 'Fn::Join': ['', [{ 'Fn::Select': [0, []] }]] }))).toBe(true);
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
