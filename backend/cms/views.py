import json
import mimetypes
import os
import re
import uuid
from pathlib import Path

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.http import FileResponse, Http404, HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from .defaults import DEFAULT_CASES, DEFAULT_SITE_CONFIG
from .models import AdminToken, PortfolioCase, SiteConfig

ALLOWED_EXTENSIONS = {
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
    '.mp4', '.webm', '.mov', '.m4v',
}

UPDATABLE_CONFIG_FIELDS = {
    'site_title',
    'wordmark',
    'handwriting',
    'scroll_hint',
    'nav_studio',
    'nav_portfolio',
    'nav_resume',
    'nav_admin',
    'hero_plate_url',
    'hero_cutout_url',
    'badge_image_url',
    'badge_photo_url',
    'case_plate_url',
    'transition_video_url',
    'badge_title_line1',
    'badge_title_line2',
    'badge_year',
    'badge_role',
    'badge_rows',
    'resume',
}


def ensure_seeded():
    User = get_user_model()
    if not User.objects.filter(username='admin').exists():
        User.objects.create_superuser('admin', 'admin@haldoren.studio', '123456')

    cfg = SiteConfig.objects.first()
    if cfg is None:
        cfg = SiteConfig.objects.create(**DEFAULT_SITE_CONFIG)

    if not PortfolioCase.objects.exists():
        for item in DEFAULT_CASES:
            PortfolioCase.objects.create(**item)

    return cfg


def get_auth_token(request):
    auth_header = request.headers.get('Authorization', '')
    if auth_header.startswith('Bearer '):
        key = auth_header[7:].strip()
        if key:
            return AdminToken.objects.select_related('user').filter(key=key).first()
    return None


def require_admin(view_fn):
    def wrapped(request, *args, **kwargs):
        token = get_auth_token(request)
        if not token or not token.user.is_active:
            return JsonResponse({'error': '未授权访问，请先登录后台。'}, status=401)
        request.admin_user = token.user
        request.admin_token = token
        return view_fn(request, *args, **kwargs)
    return wrapped


def parse_json(request):
    try:
        raw = request.body.decode('utf-8') if request.body else '{}'
        return json.loads(raw or '{}')
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None


def build_content_payload():
    cfg = ensure_seeded()
    cases = [c.to_dict() for c in PortfolioCase.objects.all().order_by('order', 'id')]
    return {
        'config': cfg.to_dict(),
        'cases': cases,
    }


@require_http_methods(['GET'])
def health(request):
    ensure_seeded()
    return JsonResponse({'status': 'ok', 'framework': 'django'})


@require_http_methods(['GET'])
def get_content(request):
    return JsonResponse(build_content_payload())


@csrf_exempt
@require_http_methods(['POST'])
def auth_login(request):
    ensure_seeded()
    data = parse_json(request)
    if data is None:
        return JsonResponse({'error': '请求体格式错误'}, status=400)

    username = str(data.get('username', '')).strip()
    password = str(data.get('password', ''))
    user = authenticate(username=username, password=password)
    if user is None or not user.is_active:
        return JsonResponse({'error': '账号或密码错误'}, status=401)

    token = AdminToken.issue(user)
    return JsonResponse({
        'token': token.key,
        'user': {
            'username': user.username,
            'is_superuser': user.is_superuser,
        },
    })


@csrf_exempt
@require_http_methods(['POST'])
def auth_logout(request):
    token = get_auth_token(request)
    if token:
        token.delete()
    return JsonResponse({'ok': True})


@require_http_methods(['GET'])
def auth_me(request):
    token = get_auth_token(request)
    if not token or not token.user.is_active:
        return JsonResponse({'authenticated': False}, status=401)
    return JsonResponse({
        'authenticated': True,
        'user': {
            'username': token.user.username,
            'is_superuser': token.user.is_superuser,
        },
    })


@csrf_exempt
@require_http_methods(['PUT', 'PATCH'])
@require_admin
def update_config(request):
    cfg = ensure_seeded()
    data = parse_json(request)
    if data is None:
        return JsonResponse({'error': '请求体格式错误'}, status=400)

    for field, value in data.items():
        if field in UPDATABLE_CONFIG_FIELDS:
            setattr(cfg, field, value)
    cfg.save()
    return JsonResponse(build_content_payload())


@csrf_exempt
@require_http_methods(['GET', 'POST'])
@require_admin
def cases_collection(request):
    ensure_seeded()
    if request.method == 'GET':
        cases = [c.to_dict() for c in PortfolioCase.objects.all().order_by('order', 'id')]
        return JsonResponse({'cases': cases})

    data = parse_json(request)
    if data is None:
        return JsonResponse({'error': '请求体格式错误'}, status=400)

    title = str(data.get('title', '')).strip()
    if not title:
        return JsonResponse({'error': '作品标题不能为空'}, status=400)

    last = PortfolioCase.objects.order_by('-order').first()
    next_order = (last.order + 1) if last else 1

    item = PortfolioCase.objects.create(
        order=int(data.get('order') or next_order),
        title=title,
        client=str(data.get('client', '')).strip(),
        category=str(data.get('category', '')).strip(),
        year=str(data.get('year', '2026')).strip(),
        desc_key=str(data.get('desc_key', f'// {title.lower()}')).strip(),
        description=str(data.get('description', '')).strip(),
        video_url=str(data.get('video_url', '/media/vell-lookbook.mp4')).strip(),
        external_link=str(data.get('external_link', '')).strip(),
    )
    return JsonResponse({'case': item.to_dict(), **build_content_payload()}, status=201)


@csrf_exempt
@require_http_methods(['PUT', 'PATCH', 'DELETE'])
@require_admin
def case_detail(request, case_id):
    ensure_seeded()
    try:
        item = PortfolioCase.objects.get(pk=case_id)
    except PortfolioCase.DoesNotExist:
        return JsonResponse({'error': '作品不存在'}, status=404)

    if request.method == 'DELETE':
        if PortfolioCase.objects.count() <= 1:
            return JsonResponse({'error': '至少需要保留 1 个作品集展示项'}, status=400)
        item.delete()
        return JsonResponse(build_content_payload())

    data = parse_json(request)
    if data is None:
        return JsonResponse({'error': '请求体格式错误'}, status=400)

    for field in ('title', 'client', 'category', 'year', 'desc_key', 'description', 'video_url', 'external_link'):
        if field in data:
            setattr(item, field, str(data[field]).strip())
    if 'order' in data:
        item.order = int(data['order'])
    item.save()
    return JsonResponse({'case': item.to_dict(), **build_content_payload()})


@csrf_exempt
@require_http_methods(['POST'])
@require_admin
def reorder_cases(request):
    ensure_seeded()
    data = parse_json(request)
    if data is None or not isinstance(data.get('ids'), list):
        return JsonResponse({'error': '需要传入 ids 数组'}, status=400)

    for idx, cid in enumerate(data['ids'], start=1):
        PortfolioCase.objects.filter(pk=cid).update(order=idx)
    return JsonResponse(build_content_payload())


@csrf_exempt
@require_http_methods(['POST'])
@require_admin
def upload_media(request):
    uploaded = request.FILES.get('file')
    if not uploaded:
        return JsonResponse({'error': '未接收到上传文件'}, status=400)

    ext = Path(uploaded.name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        return JsonResponse({'error': f'不支持的文件格式: {ext}'}, status=400)

    category = re.sub(r'[^a-z0-9_-]+', '', str(request.POST.get('category', 'asset')).lower()) or 'asset'
    filename = f'{category}_{uuid.uuid4().hex[:12]}{ext}'

    upload_dir = Path(settings.MEDIA_ROOT)
    upload_dir.mkdir(parents=True, exist_ok=True)
    dest = upload_dir / filename

    with open(dest, 'wb') as out:
        for chunk in uploaded.chunks():
            out.write(chunk)

    return JsonResponse({
        'url': f'/uploads/{filename}',
        'filename': filename,
        'size': uploaded.size,
        'content_type': uploaded.content_type or mimetypes.guess_type(filename)[0] or 'application/octet-stream',
    }, status=201)


@csrf_exempt
@require_http_methods(['POST'])
@require_admin
def reset_defaults(request):
    cfg = ensure_seeded()
    for field, value in DEFAULT_SITE_CONFIG.items():
        setattr(cfg, field, value)
    cfg.save()

    PortfolioCase.objects.all().delete()
    for item in DEFAULT_CASES:
        PortfolioCase.objects.create(**item)

    return JsonResponse(build_content_payload())


def _file_iterator(file_path, offset, length, chunk_size=64 * 1024):
    with open(file_path, 'rb') as f:
        f.seek(offset)
        remaining = length
        while remaining > 0:
            data = f.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


@require_http_methods(['GET', 'HEAD'])
def serve_upload(request, file_path):
    base = Path(settings.MEDIA_ROOT).resolve()
    target = (base / file_path).resolve()
    if not str(target).startswith(str(base)) or not target.is_file():
        raise Http404('File not found')

    file_size = target.stat().st_size
    content_type, _ = mimetypes.guess_type(str(target))
    content_type = content_type or 'application/octet-stream'

    range_header = request.headers.get('Range')
    if range_header:
        match = re.match(r'bytes=(\d+)-(\d*)', range_header)
        if match:
            start = int(match.group(1))
            end = int(match.group(2)) if match.group(2) else file_size - 1
            end = min(end, file_size - 1)
            if start > end or start >= file_size:
                resp = HttpResponse(status=416)
                resp['Content-Range'] = f'bytes */{file_size}'
                return resp

            length = end - start + 1
            resp = StreamingHttpResponse(
                _file_iterator(target, start, length),
                status=206,
                content_type=content_type,
            )
            resp['Content-Length'] = str(length)
            resp['Content-Range'] = f'bytes {start}-{end}/{file_size}'
            resp['Accept-Ranges'] = 'bytes'
            resp['Cache-Control'] = 'public, max-age=3600'
            return resp

    resp = FileResponse(open(target, 'rb'), content_type=content_type)
    resp['Content-Length'] = str(file_size)
    resp['Accept-Ranges'] = 'bytes'
    resp['Cache-Control'] = 'public, max-age=3600'
    return resp
