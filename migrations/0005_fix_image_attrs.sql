-- 历史正文里的 <img> 带着 loading="lazy" 且没有 referrerpolicy,导致图片不加载 / 被图床 403。
-- 这里一次性就地修正,不必重新抓取。
UPDATE `articles`
SET `content_html` = replace(`content_html`, '<img ', '<img referrerpolicy="no-referrer" ')
WHERE `content_html` LIKE '%<img %' AND `content_html` NOT LIKE '%referrerpolicy%';--> statement-breakpoint
UPDATE `articles`
SET `content_html` = replace(`content_html`, ' loading="lazy"', '')
WHERE `content_html` LIKE '%loading="lazy"%';
