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
    it was posted), false for any other post;
  - `mostsaver_play_urls`: all CDN mirrors listed in `PlayAddrStruct.UrlList`;
  - `mostsaver_dash_audios` (and `acodec = 'none'` / `mostsaver_audio_file_id`
    on DASH video-only formats): separate DASH audio tracks from
    `video.bitrateAudioInfo` so DASH 1080p streams are remuxed with audio.
- MostSaverTikTokPhotoIE takes /@user/photo/<id> links and reads the post from
  its /video/ page, the same way.

The MostSaver service loads them with `--plugin-dirs` (services/ytdlp/plugins)
and lists them in `--use-extractors` instead of TikTokIE. They rely on
TikTokIE's web extraction (`_create_url`, `_extract_web_data_and_status`,
`_parse_aweme_video_web`): after updating yt-dlp, run `bun run check:tools`.
"""

import json
import urllib.parse

from yt_dlp.extractor.tiktok import TikTokIE
from yt_dlp.utils import ExtractorError, int_or_none, url_or_none
from yt_dlp.utils.traversal import traverse_obj


def _video_extra(entry):
    raw = entry.get('VideoExtra')
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str) or not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def _infer_dash_acodec(entry, urls):
    path = urllib.parse.urlparse(urls[0]).path.lower()
    if 'mp4a' in path or 'aac' in path:
        return 'aac'
    if 'opus' in path:
        return 'opus'
    if 'mp3' in path or 'mpeg' in path:
        return 'mp3'
    if str(entry.get('Format') or '').lower() == 'dash' or str(entry.get('AudioFormat') or '').lower() == 'dash':
        return 'aac'
    return None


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
        if not extract_flat:
            self._attach_dash_metadata(aweme_detail, info)
        return info

    def _attach_dash_metadata(self, aweme_detail, info):
        # yt-dlp only marks /media-video-hvc1/ URLs as acodec='none' and ignores video.bitrateAudioInfo.
        # Mark every DASH bitrateInfo video stream as video-only, keep its paired audio_file_id, and
        # expose bitrateAudioInfo tracks so the service can remux full-resolution video + audio.
        dash_video_urls = set()
        dash_audio_ids = {}
        for bi in traverse_obj(aweme_detail, ('video', 'bitrateInfo', ..., {dict})) or []:
            extra = _video_extra(bi)
            is_dash = (
                str(bi.get('Format') or '').lower() == 'dash'
                or str(extra.get('format') or '').lower() == 'dash'
            )
            audio_file_id = extra.get('audio_file_id')
            if not isinstance(audio_file_id, str) or not audio_file_id:
                audio_file_id = None
            for raw_url in traverse_obj(bi, ('PlayAddr', 'UrlList', ..., {url_or_none})) or []:
                norm = self._proto_relative_url(raw_url)
                if is_dash or '/media-video-' in urllib.parse.urlparse(norm).path:
                    dash_video_urls.add(norm)
                    if audio_file_id:
                        dash_audio_ids[norm] = audio_file_id

        for fmt in info.get('formats') or []:
            if not isinstance(fmt, dict):
                continue
            fmt_url = fmt.get('url')
            if not isinstance(fmt_url, str):
                continue
            if fmt_url in dash_video_urls or '/media-video-' in urllib.parse.urlparse(fmt_url).path:
                fmt['acodec'] = 'none'
                if fmt_url in dash_audio_ids:
                    fmt['mostsaver_audio_file_id'] = dash_audio_ids[fmt_url]

        dash_audios = []
        for audio in traverse_obj(aweme_detail, ('video', 'bitrateAudioInfo', ..., {dict})) or []:
            media_type = audio.get('MediaType')
            if media_type and str(media_type).lower() != 'audio':
                continue
            url_list = audio.get('UrlList')
            if isinstance(url_list, dict):
                ordered = [url_list.get('MainUrl'), url_list.get('BackupUrl'), url_list.get('FallbackUrl')]
                ordered.extend(v for k, v in url_list.items() if k not in ('MainUrl', 'BackupUrl', 'FallbackUrl'))
            elif isinstance(url_list, list):
                ordered = url_list
            else:
                ordered = []
            seen = set()
            urls = []
            for raw in ordered:
                valid = url_or_none(raw)
                if not valid:
                    continue
                norm = self._proto_relative_url(valid)
                if urllib.parse.urlparse(norm).hostname == 'www.tiktok.com' or norm in seen:
                    continue
                seen.add(norm)
                urls.append(norm)
            if not urls:
                continue
            entry = {'urls': urls}
            acodec = _infer_dash_acodec(audio, urls)
            if acodec:
                entry['acodec'] = acodec
            bitrate = int_or_none(audio.get('Bitrate'))
            if bitrate is not None:
                entry['bitrate'] = bitrate
            quality = int_or_none(audio.get('AudioQuality'))
            if quality is not None:
                entry['quality'] = quality
            file_id = audio.get('FileId') or audio.get('FileHash')
            if isinstance(file_id, str) and file_id:
                entry['file_id'] = file_id
            dash_audios.append(entry)

        if dash_audios:
            info['mostsaver_dash_audios'] = dash_audios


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
