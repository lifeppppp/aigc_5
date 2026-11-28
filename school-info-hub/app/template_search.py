import html
import json
import re
from urllib.parse import quote

import httpx

_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    'Accept-Language': 'zh-CN,zh;q=0.9',
}
_BLOCKED = ('info.so.com', 'ranks.hao.360.com', 'image.so.com', 'feedback.html')


def _text(fragment):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', fragment))).strip()


def _usable(url):
    low = url.lower()
    return low.startswith(('http://', 'https://')) and not any(part in low for part in _BLOCKED)


def _parse(page, limit):
    results = []
    for match in re.finditer(r'<h3[^>]*>(.*?)</h3>', page, re.S):
        anchor = re.search(r'<a\b([^>]*)>(.*?)</a>', match.group(1), re.S)
        if not anchor:
            continue
        attrs, inner = anchor.groups()
        title = _text(inner)
        if not title or any(word in title for word in ('猜您关注', '更新换一换', '相关搜索')):
            continue
        md = re.search(r'data-mdurl="([^"]+)"', attrs)
        href = md.group(1) if md else ''
        if not href:
            direct = re.search(r'href="(https?://[^"]+)"', attrs)
            href = direct.group(1) if direct else ''
        href = html.unescape(href)
        if not _usable(href):
            continue
        tail = page[match.end():match.end() + 1200]
        desc = re.search(r'<(?:p|div)[^>]*class="[^"]*(?:res-desc|res-rich)[^"]*"[^>]*>(.*?)</(?:p|div)>', tail, re.S)
        snippet = _text(desc.group(1)) if desc else ''
        if not any(item['url'] == href for item in results):
            results.append({'title': title[:120], 'url': href, 'snippet': snippet[:200]})
        if len(results) >= limit:
            break
    return results


def _parse_bing(page, limit):
    results = []
    for match in re.finditer(r'<li class="b_algo".*?</li>', page, re.S):
        block = match.group(0)
        anchor = re.search(r'<h2[^>]*>.*?<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', block, re.S)
        if not anchor:
            continue
        href = html.unescape(anchor.group(1))
        title = _text(anchor.group(2))
        if not title or not _usable(href):
            continue
        desc = re.search(r'<p[^>]*>(.*?)</p>', block, re.S)
        snippet = _text(desc.group(1))[:200] if desc else ''
        if not any(item['url'] == href for item in results):
            results.append({'title': title[:120], 'url': href, 'snippet': snippet})
        if len(results) >= limit:
            break
    return results


def _parse_sogou(page, limit):
    results = []
    for match in re.finditer(r'"sup_title":"(.*?)","sup_url":"(http.*?)"', page):
        try:
            title = json.loads('"' + match.group(1) + '"')
            href = json.loads('"' + match.group(2) + '"')
        except Exception:
            continue
        title = _text(str(title))
        href = html.unescape(str(href))
        if not title or not _usable(href):
            continue
        if not any(item['url'] == href for item in results):
            results.append({'title': title[:120], 'url': href, 'snippet': ''})
        if len(results) >= limit:
            break
    return results


def _relevance_terms(query):
    core = re.sub(r'模板|范文|格式|大全|最新|精选|通用|下载|word|docx?|文档|可编辑', ' ', query, flags=re.I)
    core = re.sub(r'\s+', ' ', core).strip()
    return {core[i:i + 2] for i in range(max(0, len(core) - 1))}


def _relevant(item, terms):
    if not terms:
        return True
    text = item['title'] + ' ' + item['snippet']
    return sum(1 for term in terms if term in text) >= 2


def _answer(query, results):
    if not results:
        return ''
    lines = ['找到 %d 个与“%s”相关的来源，点击标题即可打开：' % (len(results), query), '']
    for index, item in enumerate(results, 1):
        title = item['title'].replace('[', '').replace(']', '')
        lines.append('%d. [%s](%s)' % (index, title, item['url']))
        if item['snippet']:
            lines.append('   ' + item['snippet'])
    lines.extend(['', '以上链接来自公开搜索结果，登录或下载要求以网站页面为准。'])
    return '\n'.join(lines)


async def search_templates(query, limit=6):
    query = re.sub(r'\s+', ' ', str(query or '')).strip()[:120]
    search_url = 'https://www.so.com/s?q=' + quote(query) if query else ''
    if not query:
        return {'query': '', 'results': [], 'answer': '', 'search_url': ''}
    results = []
    async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=8.0),
                                 follow_redirects=True, headers=_HEADERS) as client:
        try:
            response = await client.get('https://www.so.com/s', params={'q': query})
            response.raise_for_status()
            results = _parse(response.text, limit)
        except Exception:
            results = []
        if len(results) < 4:
            try:
                response = await client.get('https://m.sogou.com/web/searchList.jsp',
                                            params={'keyword': query})
                response.raise_for_status()
                terms = _relevance_terms(query)
                extra = [item for item in _parse_sogou(response.text, limit) if _relevant(item, terms)]
                known = {item['url'] for item in results}
                results.extend(item for item in extra if item['url'] not in known)
                results = results[:limit]
            except Exception:
                pass
        if len(results) < 4:
            try:
                response = await client.get('https://cn.bing.com/search', params={'q': query})
                response.raise_for_status()
                terms = _relevance_terms(query)
                extra = [item for item in _parse_bing(response.text, limit) if _relevant(item, terms)]
                known = {item['url'] for item in results}
                results.extend(item for item in extra if item['url'] not in known)
                results = results[:limit]
            except Exception:
                pass
    return {'query': query, 'results': results, 'answer': _answer(query, results), 'search_url': search_url}
