import {describe, expect, it} from 'vitest';
import {plain} from '../packages/app/src/lib/speech';

describe('read-aloud text', () => {
  it('drops markdown syntax and code', () => {
    const md = '## 结果\n\n测试**全部通过**，见 [报告](https://x.y/z)。\n\n```ts\nconst a = 1;\n```\n\n- 第一项\n- 第二项 `foo()`';
    const t = plain(md);
    expect(t).not.toMatch(/[#*`]|https?:/);
    expect(t).toContain('测试全部通过，见 报告');
    expect(t).toContain('（代码略）');
    expect(t).toContain('第二项 foo()');
  });

  it('cuts long replies at a sentence end', () => {
    const t = plain('这是一句话。'.repeat(200));
    expect(t.length).toBeLessThan(640);
    expect(t.endsWith('后面的内容请在屏幕上查看。')).toBe(true);
  });

  it('reads tables as plain cells', () => {
    expect(plain('| 名称 | 状态 |\n| --- | --- |\n| 构建 | 成功 |')).not.toContain('---');
  });
});
