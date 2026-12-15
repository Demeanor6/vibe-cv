from django.contrib import admin
from django.urls import include, path
from cms.views import serve_upload

urlpatterns = [
    path('django-admin/', admin.site.urls),
    path('api/', include('cms.urls')),
    path('uploads/<path:file_path>', serve_upload, name='serve_upload'),
]
