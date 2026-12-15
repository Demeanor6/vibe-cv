from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get('DJANGO_SECRET_KEY', 'hrw-cv-django-local-secret-key-change-in-prod')
DEBUG = True
ALLOWED_HOSTS = ['*']

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'cms',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
]

ROOT_URLCONF = 'portfolio_api.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'portfolio_api.wsgi.application'

import shutil

def _resolve_writable_paths():
    db_src = BASE_DIR / 'db.sqlite3'
    uploads_dir = BASE_DIR / 'uploads'
    can_write_base = os.access(BASE_DIR, os.W_OK)
    can_write_db = (not db_src.exists() and can_write_base) or (db_src.exists() and os.access(db_src, os.W_OK))
    if can_write_base and can_write_db:
        return db_src, uploads_dir

    tmp_db = Path('/tmp/hrw_cv_db.sqlite3')
    if db_src.exists() and not tmp_db.exists():
        try:
            shutil.copy2(db_src, tmp_db)
        except OSError:
            pass
    tmp_uploads = Path('/tmp/hrw_cv_uploads')
    tmp_uploads.mkdir(parents=True, exist_ok=True)
    return tmp_db, tmp_uploads

DB_PATH, MEDIA_ROOT = _resolve_writable_paths()

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': DB_PATH,
    }
}

LANGUAGE_CODE = 'zh-hans'
TIME_ZONE = 'Asia/Shanghai'
USE_I18N = True
USE_TZ = True

STATIC_URL = '/django-static/'
MEDIA_URL = '/uploads/'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Allow large video uploads (up to 150MB)
DATA_UPLOAD_MAX_MEMORY_SIZE = 150 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 150 * 1024 * 1024
