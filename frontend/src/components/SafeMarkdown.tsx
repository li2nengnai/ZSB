import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

interface SafeMarkdownProps {
  content: string;
  className?: string;
  inline?: boolean;
}

function safeUrlTransform(url: string): string {
  const trimmed = url.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return "";
}

/**
 * 安全 Markdown + KaTeX 渲染器（明暗双主题高对比度）：
 * - 禁用原始 HTML（无 rehype-raw）
 * - 仅允许 http/https 链接，拦截 javascript:/data:
 * - KaTeX 启用严格安全模式（trust: false, maxExpand: 1000, maxSize: 10）
 * - 禁止外部图片自动请求
 */
export function SafeMarkdown({ content, className = "", inline = false }: SafeMarkdownProps) {
  return (
    <div
      className={`max-w-none leading-7 break-words text-[#1D2A28] dark:text-[#EDF2EF] ${
        inline ? "inline [&>p]:inline" : "space-y-2"
      } ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [
            rehypeKatex,
            {
              trust: false,
              maxExpand: 1000,
              maxSize: 10,
              strict: "ignore",
            },
          ],
        ]}
        urlTransform={safeUrlTransform}
        components={{
          img: ({ alt }) => (
            <span className="inline-block rounded-[4px] bg-[#ECECE7] dark:bg-white/[0.08] px-2.5 py-0.5 text-xs text-[#6B6C72] dark:text-[#9899A1]">
              [已拦截外部图片{alt ? `: ${alt}` : ""}]
            </span>
          ),
          a: ({ href, children }) =>
            href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#2A836E] dark:text-[#5CD4B6] underline decoration-[#2A836E]/45 underline-offset-2 hover:brightness-110"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass && codeClass.includes("language-"));
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-[6px] bg-[#141519] border border-white/[0.08] p-3.5 text-xs font-mono text-[#7CE4C9] leading-6">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded-[4px] bg-[#E8F5F1] dark:bg-[#192C27] border border-[#2A836E]/26 dark:border-[#5CD4B6]/25 px-1.5 py-0.5 text-[0.85em] font-mono text-[#1F6A58] dark:text-[#7EE3CA]">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="overflow-x-auto my-2 rounded-[5px] border border-[rgba(22,22,24,0.11)] dark:border-white/[0.10]">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-[rgba(29,42,40,0.12)] dark:border-white/[0.10] bg-[#F2F0EB] dark:bg-white/[0.05] px-3 py-2 text-left font-semibold text-[#1D2A28] dark:text-[#EDF2EF]">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-[rgba(22,22,24,0.06)] dark:border-white/[0.06] px-3 py-2">{children}</td>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-[#1D2A28] dark:text-[#FFFFFF]">{children}</strong>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
