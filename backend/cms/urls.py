from django.urls import path
from . import views

urlpatterns = [
    path('health/', views.health, name='health'),
    path('content/', views.get_content, name='get_content'),
    path('auth/login/', views.auth_login, name='auth_login'),
    path('auth/logout/', views.auth_logout, name='auth_logout'),
    path('auth/me/', views.auth_me, name='auth_me'),
    path('admin/config/', views.update_config, name='update_config'),
    path('admin/cases/', views.cases_collection, name='cases_collection'),
    path('admin/cases/reorder/', views.reorder_cases, name='reorder_cases'),
    path('admin/cases/<int:case_id>/', views.case_detail, name='case_detail'),
    path('admin/upload/', views.upload_media, name='upload_media'),
    path('admin/reset/', views.reset_defaults, name='reset_defaults'),
]
