"""MostSaver: what yt-dlp's TikTok extractor leaves out of a TikTok post.

yt-dlp reads every TikTok post from its /video/ page: a video's formats or,
for a photo post, only its sound (as an audio-only format), leaving the photos
out. No built-in extractor takes /@user/photo/<id> links either.

- MostSaverTikTokIE takes the links TikTokIE takes and extracts them exactly
  as TikTokIE does (same requests, same handling of TikTok's pages). It only
  adds to the result:
  - `mostsaver_photos`, for a photo post: each photo in the post's order, with
    the URLs TikTok lists for it and its size. Photo stories need it: their
    short links lead to a /video/ address, never to /photo/;
  - `mostsaver_story`: true for a story (a post TikTok removes 24 hours after
    it was posted), false for any other post.
- MostSaverTikTokPhotoIE takes /@user/photo/<id> links and reads the post from
  its /video/ page, the same way.

The MostSaver service loads them with `--plugin-dirs` (services/ytdlp/plugins)
and lists them in `--use-extractors` instead of TikTokIE. They rely on
TikTokIE's web extraction (`_create_url`, `_extract_web_data_and_status`,
`_parse_aweme_video_web`): after updating yt-dlp, run `bun run check:tools`.
"""

import urllib.parse

from yt_dlp.extractor.tiktok import TikTokIE
from yt_dlp.utils import ExtractorError, int_or_none, url_or_none
from yt_dlp.utils.traversal import traverse_obj


class MostSaverTikTokIE(TikTokIE):
    IE_NAME = 'MostSaverTikTok'
    _EMBED_REGEX = []
    _TESTS = []

    def _parse_aweme_video_web(self, aweme_detail, webpage_url, video_id, extract_flat=False):
        info = super()._parse_aweme_video_web(aweme_detail, webpage_url, video_id, extract_flat=extract_flat)
        images = traverse_obj(aweme_detail, ('imagePost', 'images', {list}))
        if images:
            info['mostsaver_photos'] = [{
                'urls': traverse_obj(image, ('imageURL', 'urlList', ..., {url_or_none})) or [],
                'width': traverse_obj(image, ('imageWidth', {int_or_none})),
                'height': traverse_obj(image, ('imageHeight', {int_or_none})),
            } for image in images]
        # A story says when it expires, in milliseconds; other posts have no such field.
        info['mostsaver_story'] = bool(traverse_obj(aweme_detail, ('story', 'ExpiredAt', {int_or_none})))
        # TikTok lists all CDN mirrors (e.g. v16 Akamai and v19 Fastly) in PlayAddrStruct.UrlList,
        # while yt-dlp only reads the single playAddr string when bitrateInfo is absent (e.g. 4K posts).
        play_urls = [
            self._proto_relative_url(u)
            for u in traverse_obj(aweme_detail, ('video', 'PlayAddrStruct', 'UrlList', ..., {url_or_none})) or []
        ]
        play_urls = [u for u in play_urls if urllib.parse.urlparse(u).hostname != 'www.tiktok.com']
        if play_urls:
            info['mostsaver_play_urls'] = play_urls
        return info


class MostSaverTikTokPhotoIE(MostSaverTikTokIE):
    IE_NAME = 'MostSaverTikTokPhoto'
    _VALID_URL = r'https?://(?:www\.|m\.)?tiktok\.com/@(?P<user_id>[\w.-]+)/photo/(?P<id>\d+)'

    def _real_extract(self, url):
        post_id, user_id = self._match_valid_url(url).group('id', 'user_id')
        # TikTok serves a photo post's data only on its /video/ address.
        page_url = self._create_url(user_id, post_id)
        post, status = self._extract_web_data_and_status(page_url, post_id)
        if status in (10216, 10222):
            # 10216: private post; 10222: private account
            self.raise_login_required('This post is private. Log into an account that has access')
        if not post or status != 0:
            raise ExtractorError(f'Post not available, status code {status}', video_id=post_id, expected=True)
        return self._parse_aweme_video_web(post, page_url, post_id)
