"""TodoSaver: TikTok photo posts through yt-dlp's own TikTok extractor.

yt-dlp reads a photo post like a video (its sound comes out as an audio-only
format), but no built-in extractor takes /@user/photo/<id> links and the
photos are left out. This extractor takes those links, has TikTokIE fetch the
post exactly as it does for a video (same requests, same handling of TikTok's
pages) and adds the photos to the result as `todosaver_photos`: for each photo,
in the post's order, the URLs TikTok lists for it and its size.

The TodoSaver service loads it with `--plugin-dirs` (services/ytdlp/plugins).
It relies on TikTokIE's web extraction (`_create_url`,
`_extract_web_data_and_status`, `_parse_aweme_video_web`): after updating
yt-dlp, run `bun run check:tools` with photo posts.
"""

from yt_dlp.extractor.tiktok import TikTokIE
from yt_dlp.utils import ExtractorError, int_or_none, url_or_none
from yt_dlp.utils.traversal import traverse_obj


class TodoSaverTikTokPhotoIE(TikTokIE):
    IE_NAME = 'TodoSaverTikTokPhoto'
    _VALID_URL = r'https?://(?:www\.|m\.)?tiktok\.com/@(?P<user_id>[\w.-]+)/photo/(?P<id>\d+)'
    _EMBED_REGEX = []
    _TESTS = []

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

        info = self._parse_aweme_video_web(post, page_url, post_id)
        info['todosaver_photos'] = [{
            'urls': traverse_obj(image, ('imageURL', 'urlList', ..., {url_or_none})) or [],
            'width': traverse_obj(image, ('imageWidth', {int_or_none})),
            'height': traverse_obj(image, ('imageHeight', {int_or_none})),
        } for image in traverse_obj(post, ('imagePost', 'images', {list})) or []]
        return info
